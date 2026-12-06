# Runbook

How to set up, deploy and operate KodSpot Praxis. Written before the system exists: every procedure here is the intended one and is verified, and corrected, as it is first used. "Runbooks verified" is a launch exit criterion. Last updated 3 Dec 2026.

## 1. Accounts and who holds them

| Account | Used for | Holder |
|---|---|---|
| GitHub | Private repo, Actions, GHCR | Kishan |
| AWS company account (has the credits) | EC2 VM, disk, snapshots, S3, SSM, budgets | Kishan |
| AWS personal account (has SES) | SES identity for `kodspot.online`, send-only SMTP user | Kishan |
| Cloudflare (KodSpot) | DNS for `kodspot.online`, Tunnel, Access, WAF, Turnstile | Kishan |
| Anthropic | API key for "Improve my method" | Kishan |
| External monitor | Site-down and backup heartbeat checks | Kishan |

**Never touch:** DNS for `kodspot.in` or `kodspot.com`, or the other product's SES identities, configuration sets or credentials.

## 2. Local setup (Windows 11)

1. Install Node 24 or later and pnpm 9 or later. The project pins its own Node and pnpm versions (`package.json`) and pnpm downloads them. Docker is not needed.
2. `pnpm install`
3. `pnpm setup:local` creates `.env.local` with random local secrets. Do not edit or print it by hand.
4. `pnpm stack:up` starts PostgreSQL 18 from the project folder. The first run downloads the portable Windows build (about 390 MB, checked against a pinned SHA-256) into the ignored `.local/` folder. No install and no admin rights. `pnpm stack:down` stops it. The same command puts Typst 0.15.1 (the PDF journal) in `.local/typst`, checked against its pinned SHA-256; the worker finds it there, or at `TYPST_BIN`.
5. `pnpm db:migrate`, then `pnpm db:seed`.
6. `pnpm dev` starts the API, worker and web app. Open `http://demo.localhost:5173`.

Notes for this machine: the project path contains a space, so quote it. The PC also runs other work, so stop the database (`pnpm stack:down`) when not building. Docker work (the production image, Linux screenshots, render measurements) runs in GitHub Actions, not on this PC.

## 3. Daily loop

1. Branch from `main`. Never commit to `main` directly.
2. Build with tests. The Stop hook runs type-check and lint.
3. Open a pull request. CI runs static, unit and integration layers.
4. Claude merges it once CI is green and the reviewer agent passes (Kishan may merge too). The image builds and deploys to dev, and the full Playwright suite runs against live dev.
5. When ready, tag `vX.Y.Z` and start the prod deploy by hand (section 6).

## 4. First-time cloud setup

Do these once, in this order. Each needs Kishan, because each creates billable or account-level resources.

**AWS company account**

1. Budgets with alerts at $5, $15 and $30 a month. Repeat on the personal account.
2. EC2 `t4g.medium`, Ubuntu 24.04 LTS arm64, `ap-south-1`, 40 GB encrypted gp3, one public IPv4.
3. Security group with zero inbound rules.
4. Instance role with SSM access only. Shell access is through SSM Session Manager.
5. Four S3 buckets: a files bucket and a backup bucket for each of prod and dev (for example `praxis-prod-files` and `praxis-prod-backup`; S3 names are global, so adjust if taken). All private, with versioning and encryption on. Set old versions to expire, so a deleted file does not live on as a hidden version; the number of days is fixed in Phase 0B. The files buckets also get a 2-day expiry on `incoming/` and CORS for the app's own origins.
6. Four IAM users: for each environment, an app user limited to its files bucket and a backup user limited to its backup bucket.
7. A weekly EBS snapshot policy.
8. A GitHub OIDC role allowed to run only the deploy SSM command. The dev role trusts the `main` branch; the prod role trusts `v*` tags.

**AWS personal account (SES)**

9. Confirm SES in Mumbai has production access.
10. Add the `kodspot.online` domain identity with DKIM and a custom MAIL FROM of `mail.kodspot.online`.
11. Create a configuration set used only by Praxis, with bounce and complaint events sent to an SNS topic.
12. Create a send-only IAM user limited to that identity and configuration set, and make its SMTP credentials.

**Cloudflare**

13. DNS records for `praxis`, `praxis-dev` and `praxis-dev-b` on `kodspot.online`, plus the SES DKIM, MAIL FROM and DMARC records.
14. Two Tunnels, one per environment.
15. An Access application covering both dev hosts, with Kishan's login and one service token for tests.
16. Turnstile widget for prod.

**The VM**

17. Install Docker. Add 2 GB of swap. Configure chrony with the AWS time service and Indian NTP servers.
18. Create `/opt/praxis/dev` and `/opt/praxis/prod`, each with its Compose file and a root-only `.env`.
19. Start both projects. Check `/healthz` and `/readyz` through each host.

## 5. Health checks

| Endpoint | Means |
|---|---|
| `/healthz` | The process is up |
| `/readyz` | Database, job queue and the file store answer |
| `/version` | The image digest that is running |

## 6. Deploy

> **Not built yet (Phase 0B).** Only `ci.yml` exists. The image holds the app and the worker, not
> dbmate or the sync in `scripts/db.ts`, so it cannot migrate a database yet. Phase 0B adds a
> migrate entry to the image (the dbmate binary and a small owner-role script that runs
> `dbmate up` and the three syncs) and the two deploy workflows. The steps below are the target.

**Dev** is automatic on merge to `main`.

**Prod**

1. Check dev is green for the image you want.
2. Tag: `git tag vX.Y.Z` on that commit and push the tag.
3. In GitHub Actions run "deploy-prod" by hand, give the tag and type the confirmation.
4. The workflow takes a backup, runs migrations, deploys the same image digest that passed on dev, and runs the smoke test. After migrating it must also run the sync that `pnpm db:migrate` runs locally (permissions, system roles, default units, in `scripts/db.ts`): without it, existing colleges miss permissions added by a release, such as `sessions.*` in Phase 3.
5. Check `/version`, sign in, open a record.

**Rollback:** run "deploy-prod" with the previous tag. Roll back the image only: migrations are backward compatible for one release, so the older image runs on the newer schema. Never run a down step in prod: several destroy data (the erasure archive, announcements, the retention warnings, the audit chain's `actor_kind`). If a schema change itself must be undone, restore the backup taken before the deploy. Down steps are for local development only.

## 7. Database

| Task | How |
|---|---|
| New migration | `pnpm db:new <name>`; write both the up and the down part |
| Apply | `pnpm db:migrate` (also regenerates `schema.sql` and types) |
| Undo the last one locally | `pnpm db:rollback` |
| Backups | pgBackRest: continuous WAL and a daily full backup to S3 Mumbai, 35 days kept |
| Check backups | `pgbackrest info` inside the Postgres container |
| Restore to a point in time | Stop the app, `pgbackrest restore --type=time --target=<time>`, start Postgres, check, start the app |
| Monthly restore drill | Automated: restores into a throwaway stack with no network route in, runs checks, writes `docs/qa/restore-drills/<date>.md`, destroys the stack |

Never restore prod data into dev. Dev holds synthetic data only.

## 8. Secrets

- Live only in `/opt/praxis/<env>/.env` on the VM (root-readable) and in Kishan's password manager.
- Never in the repo, CI logs, chat or screenshots. Claude Code cannot read env files.
- Make each secret with `openssl rand -base64 32`; never type one.
- Rotate on any suspicion, when a person with access leaves, and yearly: database passwords, `AUTH_SECRET` (signs everyone out, and makes every authenticator-app secret and backup code unreadable: staff who use an authenticator app must set it up again, so rotate it only with that plan, until the auth library is given the old key alongside the new one), storage keys, `DATA_ENCRYPTION_KEY` (between classes: a window open at that moment is closed the next time it is used, and the professor opens it again; a reset email still queued is not sent, and the person asks again. The API and the worker must get the new key together), SMTP credentials, Anthropic key, Access service token. VAPID keys only on suspicion: a new pair ends every push subscription, and everyone has to turn notifications on again (ADR-0019).
- Web push keys, once per environment: `pnpm --filter @praxis/worker exec web-push generate-vapid-keys` gives `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`; `VAPID_SUBJECT` is `mailto:` an address that reads mail from push services. All three go in the env file of both the app and the worker. Without them push is off and the inbox still carries announcements.
- The pgBackRest cipher pass must exist in two places. Without it the backups cannot be read.

## 9. Colleges and data

| Task | Command (super-admin CLI, run on the VM through SSM) |
|---|---|
| Create a college | `pnpm admin tenant:create --name ... --host ...` |
| Import the catalogue | `pnpm admin catalogue:import --host <college host> --ingredients ingredients.csv --dishes dishes.csv --dry-run`, then without `--dry-run`. Columns are listed at the top of `apps/api/src/catalogue-import.ts`. |
| Import people | In the app: the principal, People, Import (CSV, checked row by row before anything is kept). There is no CLI command |
| A taken-over account | `pnpm admin account:lock --host <college host> --email <address> --reason "…"`, later `pnpm admin account:reopen` with the same options: `docs/INCIDENT_RUNBOOK.md` section 3. The app role in the college's context, one transaction each, audited as the operator |

Imports validate every row, report errors without changing anything, and are safe to run twice.

## 10. Routine

| When | What |
|---|---|
| Daily, automatic | Backup and heartbeat; retention job (`retention-nightly`, 03:00 India time: erasures due, the locked archive, selfies, journal files, the AI cache, old emails, sessions and invites; one log line per college, `Retention for <college id>: {...}`; every worker line is JSON, its text in `msg`); error and disk alerts |
| Weekly | Read the alert mail; check both AWS bills; apply security-update PRs |
| Monthly | Read the restore-drill report; review Access users; check the AI spend ledger |
| Each term | Review who has catalogue-edit grants; test sign-in on a real iPhone and Android |
| Yearly | Rotate secrets; review this runbook |

## 11. Moving to another cloud

1. Start a Linux VM with Docker and copy `infra/`.
2. Restore the database from pgBackRest.
3. Point both Tunnels at the new VM.
4. Replace the deploy trigger (the SSM step) with SSH over the Tunnel.
5. Keep or move the S3 buckets; they only need an S3-compatible store in India.

## 12. Never

- Read, print or commit a secret.
- Put real personal data in dev, tests or screenshots.
- Push to `main`, deploy to prod, add a paid service, or change hosting or auth without Kishan's say.
- Edit a migration that has run.
