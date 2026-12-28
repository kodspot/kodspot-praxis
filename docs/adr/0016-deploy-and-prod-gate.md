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
- `.claude/settings.json` makes Claude Code ask before pushing or creating a version tag and the other prod routes (amendment below).
- Every GitHub Action is pinned to a commit hash.

## Alternatives considered

- **GitHub required reviewers.** Not available on this plan for a private repo. Used while the repository is public (amendment below).
- **SSH over the Tunnel with a stored key or service token.** Cloud-neutral, but a long-lived secret in GitHub. Kept as the route when leaving AWS.
- **A self-hosted runner on the VM.** A runner with Docker access is root on the prod host.
- **The VM polling the registry.** No push channel, but prod still needs a manual trigger and the pipeline cannot easily wait for the result.

## Consequences

- The manual start, the typed confirmation and the `production` environment's approval are the gate (amendment below).
- The SSM command and OIDC roles are the only AWS-specific parts of the deploy. The script on the VM is plain Docker.
- Migrations must be backward compatible for one release, so rolling back the image is safe.
- GitHub Free gives a limited number of CI minutes. PR checks are kept short, and the full suite can also run from Kishan's PC.
- GitHub Pro, at $4 a month, would add enforced branch protection. It was offered and is not yet accepted.

## Amendment, 9 December 2026: built as planned, with fixed SSM documents and an approval

Built: `.github/workflows/deploy.yml`, `.github/scripts/ssm-release.sh`, `infra/release.sh`, `infra/ssm/Praxis-Release-Dev.json` and `infra/ssm/Praxis-Release-Prod.json`.

- **The image** is built by CI on GitHub's arm64 runner when CI passes on a push to `main`, and pushed to GHCR (`ghcr.io/kodspot/kodspot-praxis`, tagged with the commit, deployed by digest). Nothing is built on the VM, so a build never competes with prod for its memory.
- **Dev** deploys that digest through the SSM document `Praxis-Release-Dev`: the VM fetches the commit's scripts and runs `infra/release.sh dev`, which records `/opt/praxis/released/<commit>` (the digest) only when `deploy.sh` succeeded.
- **Prod** runs Deploy by hand on a `v*` tag, with the typed confirmation, in the GitHub environment `production`, which waits for Kishan's approval and admits only `v*` tags. The SSM document `Praxis-Release-Prod` takes only the commit, and `release.sh prod` deploys only a digest dev recorded as deployed successfully. A rollback deploys an earlier tag: its image is pulled again from the registry by digest, even after the VM pruned it. Before deploying, prod's current image is saved in `/opt/praxis/prod/previous-image`.
- **Least privilege.** The dev role may send only `Praxis-Release-Dev`, and the prod role only `Praxis-Release-Prod`; AWS checks each parameter against a pattern (a commit hash, an image digest). Each role still runs the named commit's own scripts as root, so the prod document first refuses any commit dev has not released (`/opt/praxis/released/<commit>`, written only by a successful dev deploy) before fetching its code: a tag on a commit that never passed dev, or a commit that exists only in a fork, stops there. The prod role trusts only the `production` environment of this repository, so editing the workflow on a tag cannot skip the approval.
- **The operator key (accepted risk, Kishan, 9 Dec 2026).** The IAM user `praxis-operator`, used by Claude from Kishan's PC, may also send `AWS-RunShellScript` to this one instance: that is root on the VM, which hosts prod too. It replaces SSH (which gave the same), is scoped to one instance, holds no other AWS right, is kept only in Kishan's key folder, and is rotated every 90 days or removed when no longer needed. Claude never deploys prod: that is a rule Claude follows, and the approval in GitHub is a human checkpoint, not a barrier against Kishan's PC. The PC's `gh` login is Kishan's, with admin rights, and the operator key can run `release.sh prod` directly; Kishan chose (9 Dec 2026) ask rules in `.claude/settings.json`: pushing or creating a version tag in any form, starting, repeating or approving a run (`gh workflow run`, `gh run rerun`, `gh api` on dispatches, pending deployments, environments, `graphql`, git refs and releases), anything naming the prod release, `deploy.sh`, `release.sh` or `admin.sh` with prod, any `aws` command, the operator's SSM scripts (named `praxis-ssm…`) and any `ssh` stop for his OK first. They are a speed bump, not a barrier: any script holding the operator key, or a command written to dodge the patterns, could still reach the VM.
- **Identifiers** stay out of the public repository: the role ARNs and the instance ID are GitHub secrets.
- Amended 21 Dec 2026: a new version whose API does not become healthy within three minutes is replaced by the one that ran before, and the deploy fails (`infra/deploy.sh`).
- Amended 21 Dec 2026, built once: CI's "Docker image" job builds on an arm64 runner, starts and scans the image, and on a push to `main` pushes it to GHCR tagged with the commit. It writes the pushed digest to an artifact of that run (`image-digest`). The Deploy workflow no longer builds: it reads the digest from the artifact of the CI run that triggered it, and deploys by that digest. Only that run, on a push to `main`, can write its artifacts, so the old guarantee holds (what runs was built from the commit on `main`); the tag in the registry is never trusted, because any workflow in the repository could push one. When the repository becomes private this step needs nothing more. Before, CI checked an amd64 build and a second, unchecked arm64 build was deployed, with its own downloads that could fail.
- Amended 28 Dec 2026: the migrate step also removes from the built-in roles what their defaults no longer list (audit A82), before the new API starts. So that the version before can still run, a permission key leaves DEFAULT_ROLES one release after the code stops asking for it, unless taking the right away is the point.
- Not yet: the Playwright suite against live dev after each deploy, and a smoke test on prod's own host once it has one.
- When the repository becomes private: the GHCR package and the commit archive need a read-only token on the VM, and required reviewers on a private repository need a paid GitHub plan.

## Amendment, 28 Dec 2026: `main` is protected

A repository ruleset, "Protect main" (Kishan approved): changes come by pull request, the ten checks of CI must pass on the commit, and `main` cannot be deleted or force-pushed, by anyone. No approving review is asked for, as there is one owner. GitHub's Team plan keeps rulesets on a private repository, so it stays when the repository becomes private. The required reviewer on `production` does not: then a prod release is approved by starting it, by hand and with the typed confirmation above. A check renamed in `ci.yml` must be renamed in the ruleset too, or no pull request can merge.
