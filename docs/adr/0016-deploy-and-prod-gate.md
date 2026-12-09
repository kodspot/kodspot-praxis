# ADR-0016: Deploy pipeline and the prod approval gate

Status: Accepted (Kishan, 3 Dec 2026)

## Context

Fixed: deploy to dev automatically; deploy to prod only from a tagged release with Kishan's manual approval, after a backup and migrations. The VM has no inbound port. Kishan tests every change against live dev, and wants what passed on dev to be exactly what reaches prod.

GitHub's "required reviewers" gate on deployment environments is not available for private repos below the Enterprise plan. Branch protection on a private repo may also need a paid plan (not verified).

## Decision

**Build once, promote the same image.**

1. A pull request runs static checks, unit tests and integration tests.
2. Merge to `main` builds one arm64 image on a native ARM runner and pushes it to GHCR, tagged with the commit and recorded by digest.
3. The dev job deploys that digest: run migrations, seed synthetic data, restart, wait for `/version` to show the digest.
4. The full Playwright suite runs against live dev.
5. **Prod** is a separate workflow that only starts by hand (`workflow_dispatch`). It takes a `v*` tag and a typed confirmation, refuses a commit whose dev run was not green, then: backup, migrations, deploy the **same digest**, smoke test.

**Trigger without inbound ports or stored secrets.** GitHub Actions assumes an AWS role through OIDC and runs one SSM command, which calls a deploy script on the VM. The dev role trusts only the `main` branch. The prod role trusts only `v*` tags. Neither can do anything else.

**Guards for `main` and prod.**

- A local pre-push hook (lefthook) refuses pushes to `main`.
- `.claude/settings.json` makes Claude Code ask before any `git push` and before anything matching `deploy-prod`.
- Every GitHub Action is pinned to a commit hash.

## Alternatives considered

- **GitHub required reviewers.** Not available on this plan for a private repo.
- **SSH over the Tunnel with a stored key or service token.** Cloud-neutral, but a long-lived secret in GitHub. Kept as the route when leaving AWS.
- **A self-hosted runner on the VM.** A runner with Docker access is root on the prod host.
- **The VM polling the registry.** No push channel, but prod still needs a manual trigger and the pipeline cannot easily wait for the result.

## Consequences

- The manual start plus typed confirmation is the approval. Only Kishan's account can start it.
- The SSM command and OIDC roles are the only AWS-specific parts of the deploy. The script on the VM is plain Docker.
- Migrations must be backward compatible for one release, so rolling back the image is safe.
- GitHub Free gives a limited number of CI minutes. PR checks are kept short, and the full suite can also run from Kishan's PC.
- GitHub Pro, at $4 a month, would add enforced branch protection. It was offered and is not yet accepted.

## Amendment, 9 December 2026: the image is built on the VM

Built: `.github/workflows/deploy.yml`, `.github/scripts/ssm-release.sh`, `infra/release.sh`.

- **No registry.** The SSM command makes the VM download the commit's archive from GitHub and build the image there, tagged `praxis:<full commit hash>`. The build takes a few minutes on the VM and needs no registry, no registry login, and no image transfer.
- **The same image, still.** Prod deploys only an image dev already built from that exact commit: `infra/release.sh prod` refuses a commit whose image is not on the VM, and dev builds only after CI passed on `main`. The tag is the commit hash, so the image cannot be swapped under the same name.
- **Roles and identifiers stay out of the public repository**: the role ARNs and the instance ID are GitHub secrets (`AWS_ROLE_DEV`, `AWS_ROLE_PROD`, `AWS_INSTANCE_ID`).
- The operator (Claude) runs commands on the VM through SSM with the IAM user `praxis-operator`, allowed only `ssm:SendCommand` on this instance with `AWS-RunShellScript` and reading the results. The temporary SSH rule (ADR-0009 exception) is then removed.
- Not yet: the Playwright suite against live dev after each deploy (step 4), and the smoke test on prod's own host once it has one.
- When the repository becomes private, the VM needs a read-only token to download the archive (`shortcut:` in `ssm-release.sh`).
