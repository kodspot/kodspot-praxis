# Runbook

How to set up, deploy and operate KodSpot Praxis. Written before the system exists: every procedure here is the intended one and is verified, and corrected, as it is first used. "Runbooks verified" is a launch exit criterion. Last updated 7 Dec 2026.

## 1. Accounts and who holds them

| Account | Used for | Holder |
|---|---|---|
| GitHub | Repo (public until launch, then private), Actions, GHCR | Kishan |
| AWS company account (has the credits) | EC2 VM, disk, snapshots, S3, SSM. It also runs other KodSpot products: never touch their instances | Kishan |
| AWS personal account (has SES) | **Email only**: SES identity `kodspot.app`, configuration set `praxis-transactional`, send-only user `praxis-ses-smtp`. It also sends for `kodspot.com`: never change that identity | Kishan |
| Cloudflare (KodSpot account) | Registrar and DNS for `kodspot.app`, Tunnel, Access, WAF, Turnstile, Email Routing | Kishan |
| Anthropic | API key for "Improve my method" | Kishan |
| External monitor | Site-down and backup heartbeat checks | Kishan |

**Never touch:** DNS for `kodspot.in`, `kodspot.com` or `kodspot.online`, or the other product's SES identities, configuration sets or credentials. In Cloudflare, check the zone name says `kodspot.app` before changing anything; in AWS, check the account shown at the top right.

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

Done 6 and 7 December 2026 (ADR-0009, ADR-0017, ADR-0023). Kishan keeps a private illustrated guide with every screen, outside Git. Account numbers and addresses are not written in this repository.

**AWS company account, Mumbai**

1. VM `praxis-vm-prod-dev`: `t4g.medium`, Ubuntu 24.04 LTS **Arm** (pick the architecture before the type), 40 GB encrypted gp3, auto-assigned public IPv4 (no Elastic IP: only a stop and start changes it), termination protection, metadata V2 only, credit specification Unlimited.
2. Security group `praxis-vm-sg`: no web ports, since traffic arrives through the Tunnel. **Temporary exception to ADR-0009** (from 6 Dec 2026): one inbound rule, SSH from the operator's IPv4 `/32`, used to build the server before deploys run through SSM. It is removed before dev carries any test traffic (`docs/qa/phase-0b.md`, open items).
3. Instance role `praxis-vm-role` with `AmazonSSMManagedInstanceCore`.
4. Four private buckets, General purpose, **Account Regional namespace** (AWS appends `-<account id>-ap-south-1-an`): `praxis-prod-files-…`, `praxis-prod-backup-…`, `praxis-dev-files-…`, `praxis-dev-backup-…`. ACLs disabled, all public access blocked, versioning on, SSE-S3 with Bucket Key.
5. Lifecycle rules. Files buckets: `incoming-2-days` (prefix `incoming/`, current versions expire after 2 days, noncurrent after 1) and `old-versions-1-day` (the live rule kept its first name, `old-versions-30-days`; noncurrent after 1 day, expired delete markers, incomplete multipart uploads after 1 day), so a deleted or erased file is gone within about two days and the retention promises of `docs/PRIVACY.md` section 7 hold (a selfie lives 7 days, not 37). Backup buckets: `old-versions-7-days` (noncurrent after 7 days, delete markers, multipart after 1 day); pgBackRest's retention is 19 days, so with weekly fulls, nightly expiry and those 7 days erased data leaves the backups within 35 (section 7). "Newer versions to retain" stays empty, or erased files would survive.
6. No CORS rule is needed: files pass through the app, never from the browser to S3 (ADR-0017 amendment of 7 Dec 2026). The rules saved on the files buckets during setup do no harm and can be deleted.
7. Four IAM users, each with one inline policy for one bucket (`s3:ListBucket` on the bucket; `GetObject`, `PutObject`, `DeleteObject` on its objects): `praxis-prod-app`, `praxis-prod-backup`, `praxis-dev-app`, `praxis-dev-backup`. Access keys downloaded as CSV and never opened in a spreadsheet (one key was corrupted that way and replaced). Each key was tested from the VM against its own bucket and refused on the other three.
8. No budget or cost alarm, on either AWS account (Kishan, 7 Dec 2026): the company account carries other products and is paid from credits. Cost is checked by reading the bill (section 10).
9. Deploys (9 Dec 2026, ADR-0016 amendment). IAM identity provider: OpenID Connect `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`. Role `praxis-deploy-dev`: trusts that provider when `aud` is `sts.amazonaws.com` and `sub` is `repo:kodspot@<org id>/kodspot-praxis@<repo id>:ref:refs/heads/main` (the repository uses GitHub's immutable subject, with the organisation's and repository's numeric IDs: `gh api repos/kodspot/kodspot-praxis/actions/oidc/customization/sub` shows the prefix). Role `praxis-deploy-prod`: the same with `sub` `repo:kodspot@<org id>/kodspot-praxis@<repo id>:environment:production`. Each has one inline policy: `ssm:SendCommand` on `arn:aws:ec2:ap-south-1:<account>:instance/<the VM>` and on its own document (`arn:aws:ssm:ap-south-1:<account>:document/Praxis-Release-Dev` or `…/Praxis-Release-Prod`), plus `ssm:GetCommandInvocation` and `ssm:ListCommandInvocations` on `*`. Systems Manager documents `Praxis-Release-Dev` and `Praxis-Release-Prod`: type Command, JSON content from `infra/ssm/`. IAM user `praxis-operator` (Claude's operator access, accepted risk in SECURITY.md): no console access, one inline policy allowing `ssm:SendCommand` on the VM with `AWS-RunShellScript` and `Praxis-Release-Dev`, plus `GetCommandInvocation`, `ListCommandInvocations` and `DescribeInstanceInformation`; its key is in Kishan's key folder only, rotated every 90 days. GitHub: secrets `AWS_ROLE_DEV`, `AWS_ROLE_PROD`, `AWS_INSTANCE_ID`; environment `production` with required reviewer Kishan and only `v*` tags.
10. The temporary SSH rule was removed on 9 Dec 2026, after v0.1.0 and v0.1.1 went through the pipeline; the operator works through SSM only. Weekly EBS snapshots (set up by Kishan, enabled 10 Dec 2026): Lifecycle Manager, a custom EBS snapshot policy `praxis weekly snapshot` targeting the instance tagged `Name` = `praxis-vm-prod-dev`, default role, weekly on Sunday at 21:30 UTC (03:00 Monday India time), 4 kept, tags copied. Four weekly snapshots keep erased data at most 4 weeks, inside the 35 days of `docs/PRIVACY.md` section 7; so no Recycle Bin retention rule may cover EBS snapshots in this region.

**Cloudflare, `kodspot.app`**

10. Registered at Cloudflare Registrar (1 year, auto-renew, WHOIS privacy). DNSSEC on.
11. SSL/TLS Full (strict); Always Use HTTPS; minimum TLS 1.2; TLS 1.3; Opportunistic Encryption; Automatic HTTPS Rewrites; Certificate Transparency Monitoring to Kishan. HSTS after launch. Do not use the "Email Security" wizard: it does not know about SES.
12. Email Routing: `support@`, `privacy@` and `dmarc@kodspot.app` forward to Kishan's inbox; catch-all disabled (drop). It owns the root MX and SPF records.
13. Tunnels: `praxis-dev` (dev hosts) and `praxis-prod` (`praxis-kle`, `praxis-demo`, `praxis-admin.kodspot.app`), each route a published application to `http://api:3000`. Access: `praxis-dev` over both dev hosts (Kishan only, plus the service token `praxis-e2e-dev` for tests) and `praxis-admin` (Kishan only, Cloudflare one-time PIN, 12 hours). Turnstile: widget `praxis-prod` (Managed, no pre-clearance) on the three prod hosts; dev uses Cloudflare's test keys.

**AWS personal account (SES), Mumbai**

14. Production access confirmed. Bounces and complaints (9 Dec 2026, ADR-0011; live since 10 Dec 2026, the subscription confirmed through Cloudflare): SNS topic `praxis-ses-events` (Standard, default access policy) in this account and region; its ARN is prod's `SES_EVENTS_TOPIC_ARN` in `/opt/praxis/prod/app.env` (the API restarts to read it). Subscription: HTTPS to `https://praxis-kle.kodspot.app/email-events`, confirmed by the app itself. Event destination `praxis-bounces` on `praxis-transactional`: Hard bounces and Complaints, to that topic. The worker tags each prod message with its college and email (`X-SES-MESSAGE-TAGS`), which SES quotes back; a hard bounce then shows on the person as "Invite not delivered", a complaint as "Invite marked as spam", and both count on the dashboard. Identity `kodspot.app`: Easy DKIM RSA 2048, custom MAIL FROM `mail.kodspot.app`, "Publish to Route53" unticked. Configuration set `praxis-transactional`.
15. DNS records in Cloudflare, all **DNS only**: three DKIM `CNAME` records `<token>._domainkey` → `<token>.dkim.amazonses.com`; `mail` `MX 10 feedback-smtp.ap-south-1.amazonses.com`; `mail` `TXT "v=spf1 include:amazonses.com ~all"`; `_dmarc` `TXT "v=DMARC1; p=none; rua=mailto:dmarc@kodspot.app; fo=1"`.
16. Send-only user `praxis-ses-smtp`: an ordinary IAM user (not "Mail Manager SMTP", which is paid) with one inline policy allowing `ses:SendRawEmail` on the identity and the configuration set, only when `ses:FromAddress` is `*@kodspot.app`. Its SMTP password is derived from the access key on the VM (the AWS SigV4 SMTP derivation for `ap-south-1`).
17. Tested 7 Dec 2026: sent from `no-reply@kodspot.app` to `support@kodspot.app` and delivered to the inbox with SPF, DKIM and DMARC passing; the same key sending as `@kodspot.com` was refused (`554 Access denied`).

**The VM**

18. Docker and Compose, container logs capped (`20m` × 5), 2 GB swap (`vm.swappiness=10`), chrony on the Amazon Time Sync service with the Indian NTP pool as fallback, unattended security upgrades (no automatic reboot), SSM agent running.
19. `/opt/praxis` is root-only (`700`). Per environment, `/opt/praxis/<env>/` holds root-only env files: `storage.env` (files bucket and app key), `backup.env` (pgBackRest repository and backup key) and, for prod only, `mail.env` (SES SMTP). Secrets are written there by scripts and never printed.
20. Dev runs (7 Dec 2026) and prod runs (9 Dec 2026, released through the pipeline from v0.1.0); `/healthz` and `/readyz` answer 200 through every host.
21. Monitoring (healthchecks.io and UptimeRobot, free, Kishan's accounts; their alerts email him). healthchecks.io check `praxis-prod-backup` (period 1 day, grace 3 hours): its ping URL lives in `/opt/praxis/prod/heartbeat.url`, and `infra/backup.sh` pings it after each backup or `/fail` when one fails. Check `praxis-vm-health` (period 15 minutes, grace 15 minutes): its URL lives in `/opt/praxis/vm-health.url`, pinged by the `praxis-health` timer (`infra/health.sh`). Both files are root-only (`600`), written from Kishan's key folder by the operator and never printed. UptimeRobot watches `https://praxis-demo.kodspot.app/readyz` every 5 minutes. `sudo /opt/praxis/src/infra/install-timers.sh <env>` installs the backup timer and the health timer.

## 5. Health checks

| Endpoint | Means |
|---|---|
| `/healthz` | The process is up |
| `/readyz` | Database, job queue and the file store answer |
| `/version` | The image digest that is running |

## 6. Deploy

**On the VM** (`infra/`): `sudo infra/init-env.sh <env>` creates that environment's secret files once (random values, root-only, never printed; safe to run again). `sudo infra/deploy.sh <env> <image>` puts `infra/compose.yaml` in `/opt/praxis/<env>`, starts the database, runs the `migrate` service (`apps/api/src/migrate.ts`: roles, the migrations not run yet as the owner, the syncs; a migration that waits more than 15 seconds for a lock fails the deploy, so run it again), then starts the API, the worker, Mailpit on dev, and the Tunnel once `tunnel.env` exists, and waits until they are healthy. A failed migration stops the deploy before the new app starts. Replacing a container gives it time to finish: the API 30 seconds for requests in flight, the worker 90 seconds, of which its running jobs get 80 (`stop_grace_period` in `infra/compose.yaml`); a push marks each person as it reaches them, so a job cut off all the same pushes again to at most the ten it was sending to (audit A86). No port is published; the Tunnel reaches the API on the project network. Prod gets the larger memory limits of ADR-0009.

**Through SSM, never SSH** (ADR-0016 amendment, 9 Dec 2026). Each deploy role may run only its own SSM document (`infra/ssm/`, created in Systems Manager from those files): the VM fetches the commit's scripts into `/opt/praxis/releases/<commit>` and runs `infra/release.sh`. Five release folders and ten images are kept; any older image is pulled again from GHCR by digest.

**Dev** is automatic: CI builds the arm64 image once, starts it, scans it and, on a push to `main`, pushes it to GHCR under the commit's hash; when that CI run passes, the Deploy workflow reads the image's digest from that run's artifact (it builds nothing and trusts no tag) and releases it to dev. The commit is recorded in `/opt/praxis/released/` only if the deploy succeeded.

**Prod**

1. Check that the commit is recorded as released to dev (the Deploy run for it is green).
2. Tag it: `git tag vX.Y.Z <commit>` and push the tag.
3. In GitHub, Actions → Deploy → **Run workflow**, choose the tag under "Use workflow from", type `deploy production`.
4. Kishan approves the waiting `production` deployment in GitHub. Not in lab hours and not late at night (Kishan, 21 Dec 2026): a deploy restarts the app, so for a few seconds requests fail, and a tired release is how the night of 16 Dec went. Release between classes or after the last lab, with time left to watch it. Only an urgent fix for something already broken is an exception.
5. The VM takes a backup, migrates (the syncs run with the migrations), deploys the digest dev ran, and waits until every service is healthy.
6. Check `/version`, sign in, open a record.

An app already open (an installed one on a phone is resumed, not reloaded) offers "A new version of the app is ready. Update now" the next time it comes back into view, or within the hour: it compares its own build with the one in `precache.json` (audit A85). A tap reloads it into the new release; until then it runs the old one.

**Logs kept across releases:** before a release or a rollback replaces the API and worker containers, `deploy.sh` copies each one's log to `/opt/praxis/<env>/logs/<service>-<time>.log.gz` (root-only), and the 15-minute health check deletes copies older than 400 days. Read one with `sudo zcat` (audit A12). What a service writes after the copy and before it stops (its last few seconds) is not kept.

**A migration that fails:** its output goes to the root-only `/opt/praxis/<env>/migrate.log` and is never printed (a database error names the row it failed on, and the deploy's output is in the public Actions log; audit A13). The release stops before the new version starts and the old version keeps running. Only the migration that failed rolls back: those before it in the same release stay applied (the old version runs on them, as migrations are backward compatible for one release), and the next deploy continues from the one that failed. If the state must be undone, the backup taken just before the migration is the way back (prod).

**An API that does not start:** `deploy.sh` waits three minutes for the new version to become healthy. If it does not, it starts the version that ran before, keeps the new one's last log lines in the root-only `/opt/praxis/<env>/failed-start.log` (never printed: they can carry client addresses), and fails; the commit is then not recorded as released. The worker has no health check yet, so a worker that keeps restarting is not caught here (open item, `docs/qa/phase-20.md`).

**Rollback:** run Deploy with the previous tag (its image is pulled again by digest); `/opt/praxis/prod/previous-image` names what ran before the last deploy. Roll back the image only: migrations are backward compatible for one release, so the older image runs on the newer schema. Never run a down step in prod: several destroy data (the erasure archive, announcements, the retention warnings, the audit chain's `actor_kind`). If a schema change itself must be undone, restore the backup taken before the deploy. Down steps are for local development only.

## 7. Database

| Task | How |
|---|---|
| New migration | `pnpm db:new <name>`; write both the up and the down part |
| Apply | `pnpm db:migrate` (also regenerates `schema.sql` and types) |
| Undo the last one locally | `pnpm db:rollback` |
| Backups | pgBackRest in the database container (`infra/db/Dockerfile`), settings in the root-only `backup.env`: every WAL segment is archived to the environment's backup bucket (at least every 5 minutes), encrypted (`aes-256-cbc`, zstd). The `praxis-backup@<env>` timer (`infra/install-timers.sh`) runs `infra/backup.sh` nightly at 01:30 India time: full on Sundays, differential otherwise. Retention 19 days by time: pgBackRest keeps the newest full older than that, so with weekly fulls (up to 7 more days), expiry after the nightly backup (1) and the bucket's 7 days for deleted objects (plus about 1 of lifecycle lag), erased data leaves the backups within 35 days. A backup that fails also skips expiry; the heartbeat (section 4, item 21) emails Kishan when a prod backup fails or does not happen. WAL waiting for an unreachable bucket is capped (2 GiB dev, 4 GiB prod), so an outage cannot fill the disk prod shares. Every prod deploy takes an incremental backup before migrating |
| Check backups | `sudo docker exec -u postgres praxis-<env>-db-1 pgbackrest info`; archiving: `select archived_count, failed_count from pg_stat_archiver` |
| A backup now | `sudo /opt/praxis/src/infra/backup.sh <env> full` |
| Restore to a point in time | Stop the API and worker; stop the database; restore into the empty data folder with `pgbackrest restore --type=time --target="<time>"` (a copy of the volume first); start the database, check, start the app |
| Restore drill (monthly, and after any backup change) | `sudo /opt/praxis/src/infra/restore-drill.sh <env>`: restores the newest backup into a throwaway container with no published port and archiving off (it never writes to the bucket), compares counts with the live database, checks checksums, prints PASS or FAIL and destroys the copy. Write the result to `docs/qa/restore-drills/<date>.md` |

Never restore prod data into dev. Dev holds synthetic data only.

## 8. Secrets

- Live only in `/opt/praxis/<env>/.env` on the VM (root-readable) and in Kishan's password manager.
- Never in the repo, CI logs, chat or screenshots. Claude Code cannot read env files.
- Make each secret with `openssl rand -base64 32`; never type one.
- Rotate on any suspicion, when a person with access leaves, and yearly: database passwords, `AUTH_SECRET` (signs everyone out, and makes every authenticator-app secret and backup code unreadable: staff who use an authenticator app must set it up again, so rotate it only with that plan, until the auth library is given the old key alongside the new one), storage keys, `DATA_ENCRYPTION_KEY` (between classes: a window open at that moment is closed the next time it is used, and the professor opens it again; a reset email still queued is not sent, and the person asks again. The API and the worker must get the new key together), SMTP credentials, Anthropic key, Access service token. VAPID keys only on suspicion: a new pair ends every push subscription, and everyone has to turn notifications on again (ADR-0019).
- Web push keys, once per environment: `pnpm --filter @praxis/worker exec web-push generate-vapid-keys` gives `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`; `VAPID_SUBJECT` is `mailto:` an address that reads mail from push services. All three go in the env file of both the app and the worker. Without them push is off and the inbox still carries announcements.
- The pgBackRest cipher pass must exist in two places. Without it the backups cannot be read. `init-env.sh` writes it to `/opt/praxis/<env>/backup.env` (`PGBACKREST_REPO1_CIPHER_PASS`); Kishan copies it into the password manager himself through Session Manager (`sudo grep CIPHER_PASS /opt/praxis/<env>/backup.env`), so it is never shown to anyone else.

## A new security finding

A new flaw in something already shipped fails the nightly CI run, and any pull request that changes dependencies or a Dockerfile; other pull requests and pushes to `main` report it and still release (ADR-0031). Fix a critical finding within 2 days and a high one within 7. When the scan fails on such a flaw, not on a change of ours:
1. Is a fixed version out? Then upgrade it, through the normal pull request.
2. If not: is the weak code reachable in Praxis? Read the advisory against how we use the part.
3. Reachable: fix or replace the part now, with Kishan. Not reachable: add it to `.trivyignore.yaml`, scoped to that file and those CVEs only, with the reason and an end date of at most a month or two, approved by Kishan. Never switch the scan off.
4. Watch for the fixed version and take the entry out when it lands.

No entry now: the one of 16 Dec 2026 (Go's HTTP handling in the dbmate binary) went on 21 Dec 2026, when dbmate left the image (ADR-0015, amendment). cloudflared 2026.12.0 carried that Go; 2026.12.2 does not, and since 28 Dec 2026 CI scans the cloudflared image and the database image (infra/db) beside the app's, each pinned by digest (audit A102). To update one, change its tag and digest (infra/compose.yaml, infra/db/Dockerfile); the pull request's scan blocks on a known flaw.

## 9. Colleges and data

| Task | Command (super-admin CLI, run on the VM through SSM as `sudo /opt/praxis/src/infra/admin.sh <env> …`; on the PC as `pnpm admin …`) |
|---|---|
| Create a college | `admin.sh <env> tenant:create --name "<full name, as on the letterhead>" --short-name "<short name>" --slug <slug> --host <host> --principal-email <address> --principal-name "<name>" --invite-principal`. With `--invite-principal` the principal gets the invite email and chooses their own password; nothing secret is printed (the address shows masked). Everything about the principal is checked before the college is made. Without the flag, a one-time password is printed once: for synthetic colleges only, and refused on prod unless the slug ends in `demo` |
| Invite a college's principal again | `admin.sh <env> principal:invite --host <college host> --email <address> --name "<name>"`: adds the principal to a college that has none, or sends a new invite while they have not chosen a password (an expired, bounced or lost link). Refused for someone who already has a password, or whose address is not the principal's. Add `--another` to invite a second principal on purpose, with full principal rights (Kishan, 16 Dec 2026) |
| Import the catalogue | from the folder holding the files, `admin.sh <env> catalogue:import --host <college host> --ingredients /import/ingredients.csv --dishes /import/dishes.csv --dry-run`, then without `--dry-run`. Add `--update` to change items already there to match the files. Columns are listed at the top of `apps/api/src/catalogue-import.ts`. A college's principal can do the same from the Catalogue screen with Excel. |
| Import people | In the app: the principal, People, Import (CSV, checked row by row before anything is kept). There is no CLI command |
| Refresh a demo college | Back up first (`sudo /opt/praxis/src/infra/backup.sh <env> full`). Then, in the api container (it holds the files bucket's settings; the admin container has none): `sudo docker exec praxis-<env>-api-1 node apps/api/src/admin.ts demo:reset --host <demo college host>` is a dry run that lists what would go; add `--confirm` to remove it. It refuses when there are files and no file storage (APP_ENV unset, or the admin container); a file whose removal fails is listed at the end, to remove from the bucket by hand (its key names no one). Only a college whose slug ends in `demo`. It removes everything academic, the catalogue, the stores' register and the functions (with their menus, teams, updates, issued versions and duties), the photos and their files, and the fictional people's sign-ins and devices; the fictional people (addresses on `example.com`) stay only as tombstones ("Erased person", as an erasure leaves them: sign-ins, verifications, consent entries and devices removed, a `user → erased` status event), because the append-only status history points at them. Kept: every real account (principal, Demo Professor, Demo Student) with its passkeys, the college's settings and branding, and the audit log, which gains a `demo.reset` entry |
| Fill a demo college | After a reset: `sudo docker exec praxis-<env>-api-1 node apps/api/src/admin.ts demo:fill --host <demo college host> --professor-email <address> --student-email <address>`. Only a demo college with no programmes. One academy (`apps/api/src/demo-academy.ts`), dated from the day it runs: 17 dishes and activities with recipes and rates, one programme and batch, three labs, two fictional professors and 25 fictional students, a food practical 10 days ago and a service practical 3 days ago (attendance, records, reviews, photos), and a combined practical in 5 days left as a draft to date and publish. The Stores are on (Phase 21): the main store with a delivery before the first practical, what the held practicals used, a tomato wastage, a second, dearer delivery today, three items below their minimum, the combined practical in its 7-day estimate, and students' sheets starting with what the store paid. The two addresses given join the batch; an existing account is kept as it is, otherwise it is invited. Photos: `apps/api/demo-photos/CREDITS.md`. Prod's worker never sends to a reserved address (`example.com`, `.example`, `.invalid`, `.test`, `.localhost`) |
| Recount the stores once | After the release with the audit fixes of 25 Dec 2026 (v0.10.1). First `sudo docker exec praxis-<env>-api-1 node apps/api/src/admin.ts stores:recount --host <college host>`: a dry run that keeps nothing and lists, store by store, each ingredient whose stock would change and by how much. Then the same with `--apply`. Either can run at any hour: each team is one short transaction, as a submission is, so no store is held for long; a quiet hour only keeps other people's submissions out of the list. It counts every submitted sheet's usage again under today's rules, and every team that drew from the stores (ADR-0033): a sheet above the limit gives back what it took, a line resolved from an ingredient request before the fix is taken, a returned sheet or a cancelled practical gives back what it still held. Only differences are written, so running it again changes nothing. Each line says how the stock changes; where a shelf count made since the practical started already took the change in, the line says so and the stock stays as counted (the count's share is written beside the usage): nothing to count again. Audited (`stores.recounted`, with how many teams were finished, also when it stops part way; what was finished stays, and running it again finishes the rest). Does nothing where the college never turned the Stores on |
| A taken-over account | `admin.sh <env> account:lock --host <college host> --email <address> --reason "…"`, later `admin.sh <env> account:reopen` with the same options: `docs/INCIDENT_RUNBOOK.md` section 3. The app role in the college's context, one transaction each, audited as the operator |

Imports validate every row, report errors without changing anything, and are safe to run twice.

## 10. Routine

| When | What |
|---|---|
| Daily, automatic | Backup and heartbeat; retention job (`retention-nightly`, 03:00 India time: erasures due, the locked archive, selfies, journal files, the AI cache, old emails, sessions and invites; one log line per college, `Retention for <college id>: {...}`; every worker line is JSON, its text in `msg`) |
| Every 15 minutes, automatic | `infra/health.sh`: disk under 85% full; at least 10% of memory available; each environment's db, api, worker and cloudflared running (and healthy, where they have a health check) and `/readyz` answering, looked at again after 90 seconds so a deploy or a reboot does not count; in prod's logs over 16 minutes, fewer than 5 errors (API and worker), no `AUDIT CHAIN BROKEN`, fewer than 50 refused sign-in steps. All well: a ping. Anything wrong: `/fail` with the list (names and counts only, never a log line), so Kishan gets an email; a VM that stops pinging alerts too. Run it by hand: `sudo /opt/praxis/src/infra/health.sh` |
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
