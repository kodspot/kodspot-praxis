# Phase 0B: Foundation in the cloud

Started 6 Dec 2026. Branch per slice. Synthetic data only; no real person's data has entered any environment.

## 0B-a: the cloud accounts, the domain and email (6 and 7 Dec 2026)

Set up with Kishan, screen by screen. What was built is in `docs/RUNBOOK.md` section 4; the domain decision is ADR-0023.

| What | Evidence |
|---|---|
| VM `praxis-vm-prod-dev` (`t4g.medium`, Ubuntu 24.04 Arm, Mumbai, 40 GB encrypted) | Reached over SSH: `aarch64`, Ubuntu 24.04.5, 2 vCPU, 3.8 GB memory, 38 GB disk. Instance role readable from the metadata service (IMDSv2) |
| Base system | Docker 29.10 with Compose 5.8, log rotation, 2 GB swap, chrony on the Amazon Time Sync service, unattended upgrades, SSM agent active, `/opt/praxis` root-only |
| Four buckets, four keys | From the VM, with each key: put, get and delete on its own bucket succeed; listing the other environment's bucket and the other kind of bucket is refused (16 checks, all as expected). One key was corrupted by a spreadsheet and replaced; the new one passes |
| Error tracker image | Bugsink publishes an `arm64` image (checked with `docker manifest inspect`), so the open question in ADR-0009 is closed |
| Domain `kodspot.app` | Cloudflare nameservers; Universal certificate active for `kodspot.app` and `*.kodspot.app`; settings as in ADR-0023 |
| SES identity | `kodspot.app` Verified, DKIM and MAIL FROM Successful. The six DNS records answer on Cloudflare's and Google's public resolvers |
| Sending | From the VM through the SES SMTP interface: `no-reply@kodspot.app` to `support@kodspot.app` delivered to the inbox; the receiving server reported SPF pass, DKIM pass (`kodspot.app` and `amazonses.com`), DMARC pass |
| Least privilege on sending | The same key with a `From` in `@kodspot.com`: `554 Access denied` |
| Forwarding | `support@`, `privacy@`, `dmarc@kodspot.app` active; the test above arrived through `support@` |

### Not checked

- DNSSEC was still pending at Cloudflare; it completes on its own.
- The S3 CORS rules saved during setup are not used (files pass through the app, 0B-c); they can be deleted.
- Inbox placement at Gmail, Outlook and Yahoo (the plan's seed-inbox test) waits for the app to send its own mail.

### Open items (blocking where marked)

| Item | Who | Blocks |
|---|---|---|
| ~~Remove the temporary SSH rule (exception to ADR-0009 since 6 Dec 2026) once deploys run through SSM~~ Done 9 Dec 2026 (Kishan) | Kishan | |
| ~~Files buckets: old versions kept 1 day, so deleted files do not outlive the retention schedule~~ Done 7 Dec 2026: both files buckets now expire old versions, delete markers and unfinished uploads after 1 day (the rule keeps its first name, `old-versions-30-days`) | Kishan | |
| ~~SNS topic and event destination for bounces and complaints on `praxis-transactional`~~ Done 10 Dec 2026 (Kishan): the subscription is confirmed and the destination enabled. A real bounce end to end has not been seen yet | Kishan, then Claude for the webhook | |
| ~~Copy each environment's pgBackRest cipher pass into the password manager (RUNBOOK section 8)~~ Done 10 Dec 2026 (Kishan) | Kishan | |

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 6. (1) The files buckets kept deleted files 30 days as hidden versions, breaking the 7-day selfie and 35-day backup promises: the rule becomes 1 day, and pgBackRest keeps 28 days. (2) The SSH rule contradicted ADR-0009 without a record: now a dated, temporary exception with removal as a blocking item. (3) Dropping the budget alarm contradicted the go-live checklist: Cost Anomaly Detection on the company account, a budget alarm on the personal one. (4) The SES bounce and complaint destination was lost from the steps: back as an open item. (5) The mailbox the forwarded mail lands in (Hostinger, EU) was not named: added to PRIVACY sections 7 to 9 and both legal drafts. (6) The Cloudflare sign-in address and a named unrelated service were published: removed. Also: ADR-0011's note now names the registrar, ADR-0009 records the Bugsink check |
| 2 | PASS | All six and both minor points fixed. Note taken up: the first commit, which still held the Cloudflare sign-in address, was folded into one before anything was pushed |

## 0B-b: the app runs on the VM (7 Dec 2026)

| What | Evidence |
|---|---|
| Image built on the VM from the branch (Arm) | `docker build` completed; the web app, the worker, Typst and dbmate are in it |
| `infra/init-env.sh dev` | Five root-only files, values never shown: `db.env` 6, `app.env` 10, `mail.env` 5 (Mailpit), plus `storage.env` and `backup.env` from 0B-a |
| `infra/deploy.sh dev` | PostgreSQL 18.7 healthy; the migrate service created the three roles and the database, applied every migration and ran the three syncs; API, worker and Mailpit healthy |
| From the project network | `/healthz` 200, `/readyz` 200, `/version` names the image |
| Memory | API 92 MB of 256, worker 76 of 384, PostgreSQL 70 of 320, Mailpit 6 of 48 |
| A second deploy | Nothing to apply; the same image runs again |
| Bug found, test first | The worker required TLS everywhere but the PC, so every dev email to Mailpit (plain SMTP, private network) would have failed. `apps/worker/src/mail-transport.test.ts` failed, then passes: TLS is required in prod only. Prod mail also names the SES configuration set (`X-SES-CONFIGURATION-SET`), which prod now requires (`packages/shared/src/env.test.ts`) |

### Not checked

- Prod is not started yet: it waits for its Turnstile keys and the Tunnel.
- File storage on dev and prod: the S3 adapter is the next slice; until then the photo routes say storage is unavailable.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 5. (1) The platform role's URL (it bypasses row-level security) was in the API's and the worker's environment: it now lives only in `admin.env`, read by a short-lived `admin` service through `infra/admin.sh`; checked on dev, the API sees none of the platform, superuser or Postgres passwords. (2) The migrate step got the app's secrets: it now gets `db.env` only. (3) Dev had no CPU cap: every container of an environment runs in one systemd slice, and dev's is capped at one CPU and 1.5 GB in all (checked: `CPUQuotaPerSecUSec=1s`, the API's cgroup is under `praxis-dev.slice`). (4) A prod deploy could migrate without a backup: `deploy.sh prod` is refused until the backups slice. (5) Prod would not start without `SES_CONFIGURATION_SET`: `init-env.sh prod` adds it. RUNBOOK section 9 and the incident runbook use `admin.sh` |
| 2 | FAIL | 1 new, from the round 1 fix: `catalogue:import` could not read a CSV, the admin container having no mount. `admin.sh` now mounts the folder it runs from at `/import`, read-only; checked on dev, an import reads `/import/probe.csv` and answers with its column check. Also: two ellipses in RUNBOOK section 9 were written in a legacy encoding; the file is UTF-8 again. The two synthetic dev colleges (`praxis-dev`, `praxis-dev-b`) were created with `admin.sh` |
| 3 | PASS | The import fix is right and adds nothing new |

## 0B-c: file storage on S3 (7 Dec 2026)

| What | Evidence |
|---|---|
| The adapter (`packages/storage/src/s3.ts`) | Its SigV4 signer gives exactly the signature of AWS's published S3 example (GET with a Range header); PUT, GET, DELETE go to the bucket's regional address; a missing file is `null`; any other status fails loudly with the call and status only; a key that could reach another path is refused (`s3.test.ts`) |
| Settings | `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`: all four or none, required in prod (`env.test.ts`). `storageFor` gives the API and the worker the same store: a folder on the PC, S3 when set |
| On the real dev bucket | From the dev API container, through `storageFor`: put, get back the same bytes, delete, then get answers `null`; a file never written answers `null` |
| Decision | Files pass through the app (ADR-0017 amendment): no S3 origin in the CSP, no CORS on the buckets |

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. SECURITY.md (Journal, Files) and three code comments still described presigned S3 addresses: all now say the API reads the file and the guarded route serves it. Also taken up: `STORAGE_ENDPOINT` left `.env.example`; bucket names may not contain dots (they break TLS at the bucket address) |
| 2 | PASS | The wording matches the code; nothing new |
| 3 | CI | The secret scan (Semgrep) blocked synthetic test values shaped like AWS key ids: they are now `SYNTHETICKEYID000000`, and AWS's documentation key in the signer test is assembled from two parts |

## 0B-d: backups and the restore drill (7 Dec 2026)

| What | Evidence |
|---|---|
| Database image | `infra/db/Dockerfile`: PostgreSQL 18.7 with pgBackRest 2.60.1 (Arm), built on the VM by `deploy.sh` |
| WAL archiving | `wal_level=replica`, `archive_mode=on`, `archive_timeout=300`; on dev `pg_stat_archiver` shows 4 archived, 0 failed |
| Deploy | Creates and checks the stanza every deploy; in prod, an incremental backup before migrating (the refusal from 0B-b is gone) |
| Full backup | `infra/backup.sh dev full`: `20261206-230816F`, 35.3 MB database, 4 MB in the bucket, `cipher: aes-256-cbc`, status ok |
| Retention | 19 days by time (pgBackRest keeps the newest full older than that): with weekly fulls, nightly expiry, the bucket's 7 days for deleted objects and lifecycle lag, at most 35, as `docs/PRIVACY.md` promises. WAL waiting for an unreachable bucket is capped at 2 GiB (dev) and 4 GiB (prod) |
| Nightly | `praxis-backup@dev.timer` enabled, next run 20:00 UTC (01:30 India time) |
| Restore drill | `infra/restore-drill.sh dev`: the newest full backup restored into a throwaway container and WAL replayed past it to a point marked on the live database (`0/4…` to `0/12003E98`), in 45 s; live and restored copy both "2 colleges, 0 people, 2 audit entries"; 0 checksum errors; PASS; copy destroyed |

### Not checked

- ~~The backup heartbeat to an external monitor: waits for the monitor (Phase 0B alerts).~~ Built in 0B-v (9 Dec 2026).
- Prod: not started yet.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 3. (1) Time retention of 28 days keeps the full before it, so erased data could stay about 43 days: retention is now 19 days (19 + 7 + 1 + 7 + 1 = 35), corrected in RUNBOOK. (2) An unreachable bucket would let WAL fill the disk both environments share: `PGBACKREST_ARCHIVE_PUSH_QUEUE_MAX` caps it. (3) The drill compared counts at a moment that the restore did not stop at, and could fall through: it now restores to an LSN marked on the live database after waiting for that segment to be archived, and fails at once (with the restored server's last log lines) if recovery does not finish. Found while testing: `deploy.sh` let `docker compose` swallow its caller's input; it now closes its own input |
| 2 | PASS | All three fixed. Taken up: a recovery that fails during start-up no longer ends the script before its log lines are printed. Noted, not done: the count and the LSN are two statements (a commit between them gives a false FAIL, never a false PASS); the WAL cap is set but its drop behaviour was not forced on dev |
| 3 | CI | The image scan (Trivy DS-0002) refused the database image running as root: it now ends with `USER postgres`. Found with it: `deploy.sh` rebuilt the database image only when its fixed name was missing, so a changed Dockerfile would never reach the VM; the image is now tagged by the Dockerfile's content. Rechecked on dev: the database runs as postgres (`praxis-db:74a40b8c81cd`), an incremental backup ok, the drill PASS, `admin.sh` works |

## 0B-e: every photo compressed, a small copy for lists, an old-phone fallback (7 Dec 2026)

Asked for by Kishan: photos must reach S3 compressed, the phone should compress first, and an old phone that cannot must still work.

| What | Evidence |
|---|---|
| The phone | Shrinks to 2048 px, JPEG 0.85, before upload, as before, and sends that copy whenever compression worked. Only if it cannot (old browser, unreadable format) does it send the original, up to 25 MB; over that, a clear message (`apps/web/src/photo.ts`) |
| The server | Every photo decoded with sharp and stored as a JPEG of at most 2048 px (mozjpeg, quality 80) and a 640 px copy, with no metadata; orientation applied first; 60 megapixels read from the header and refused before decoding (`photo-prepare.test.ts`: a 12 MP camera photo becomes 2048 × 1536 at under a third of its size, PNG accepted, orientation kept, EXIF and the camera make gone, a 100 MP bomb refused) |
| Lists | Photo grids load `?size=thumb`; the full photo stays the default, and photos made before have no copy and fall back to it |
| No orphan files | Removing a photo, and erasure, delete both files (`mediaFileKeys`); `photos.int.test.ts` checks the copy is guarded like the photo and that both files are gone after removal |
| Everything else | Unit 99 passed, integration 313 passed. The two tests that uploaded marker-only "JPEGs" now upload real ones (`apps/api/test/real-jpeg.ts`); no assertion changed |

### Decided with Kishan (7 Dec 2026)

- No budget or cost alarm on either AWS account: removed from RUNBOOK and the go-live checklist.
- The S3 rule for old versions of files only clears the hidden copy S3 keeps after the app itself deletes a file. The app keeps photos until course end plus one year, and deleted people's photos 365 days in the locked archive (`erasure.statutory_hold_days`), so the 1-day rule never removes a photo the app keeps.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 5. (1) Memory: `sharp.concurrency` limits threads, not images, and some files (16-bit or interlaced PNG, progressive JPEG, AVIF, a 90° turn of the original) decode whole: now one photo at a time behind a queue of 3 (503 past it, which the phone retries), 8 bits per channel only, 16 MP for formats decoded whole and progressive JPEGs, 60 MP for baseline JPEGs shrunk on load, and the turn and the small copy are made from the 2048 px result; tests for each. (2) Many 25 MB uploads at once could exhaust memory: one 96 MB budget across all uploads arriving (503). (3) The original, GPS included, was sent whenever the phone's copy was no smaller, and could stay under `incoming/` after a refusal: the phone's copy is sent whenever compression worked, and the server deletes the upload in a `finally`; a test checks it is gone after a refusal. (4) HEIC cannot be decoded by sharp's prebuilt libvips: named (`heic`) and refused with a message to set the camera to JPEG; docs say AVIF only. (5) SECURITY.md, the ASVS notes and their checklist still described 6 MB and `cleanJpeg` for dish photos: updated, with the renamed test title |
| 2 | FAIL | 1 open and 1 minor. (1) The photo's bytes were read before the queue check, and the upload budget was let go when the body arrived though the route still held it: bytes are now read inside the queue, in the photo's turn (`preparePhotoFrom`, tested: one load at a time, in order, none for a refused one), one call per photo at a time (503), the budget is held until the answer is sent (`onResponse`, `onRequestAbort`) and lowered to 48 MB, and dev's API gets 384 MB so the worst case (uploads, one original and its decode) fits. (2) PRIVACY said "within the same request": now says within 2 days by the bucket rule when the phone never asks |
| 3 | PASS | Both fixed. Taken up: SECURITY.md now says a busy answer keeps the upload for the retry. Noted, not tested: the one-call-per-photo guard and the budget release on an aborted request |

## 0B-f: dev reachable through the Tunnel, behind Cloudflare Access (7 Dec 2026)

| What | Evidence |
|---|---|
| Tunnel | `praxis-dev`, one connector on the VM, edges in Mumbai. Routes `praxis-dev.kodspot.app` and `praxis-dev-b.kodspot.app` to `http://api:3000`; `/healthz` and `/readyz` answered 200 on both before Access was added, with the app's CSP and HSTS headers intact |
| Access | Self-hosted application `praxis-dev` over both hosts, 24-hour session, one Allow policy for Kishan's address only. Checked from outside: `/`, `/healthz` and `/api/me` on both hosts answer 302 to the Access sign-in, nothing from the app |
| Sign-in on dev | Every sign-in was refused "security check did not pass". Cloudflare's Turnstile test keys (dev only; prod refuses them at start-up) always answer that the check ran on `example.com`, and the app requires the college's own host name. The host check is now skipped for test keys only; with a real key a token from another site is still refused. Failing test first (`auth.int.test.ts`, Turnstile) |
| Dev accounts | Six synthetic people (principal, professor, student in each dev college) made through the dev test API, from inside the API container; the sign-ins are kept on Kishan's PC, git-ignored |
| Everything else | Unit 103 passed, integration 314 passed, type-check, lint and format clean |

### Not checked

- A sign-in on dev after the fix: it needs this change deployed.
- Automated runs against dev: they need an Access service token (next step).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | PASS | No problem found: prod parses the environment, refusing test keys, before auth is built, and the pattern cannot match a real key. Taken up: the host-check test uses a real-looking key, and RUNBOOK section 5 names the live lifecycle rule |
| 2 | PASS | Both changes checked; nothing else changed |

## 0B-g: finding your way: back links, the account menu, resizing (7 Dec 2026)

Found by Kishan on dev, the first time he used it: pages with no way back, no sign-out except on the home page, and the phone view in DevTools. Checked on dev first with a test browser past Access (service token), every principal screen at 1280 and 390 px wide and resized live.

| Found | Fixed |
|---|---|
| Security and Design opened outside the app: no navigation, no way back | Security from the menu is now inside the app (the forced set-up step still stands alone); Design has "Back to Today" |
| Pages below a module had no way back | "Back to …" on Import a list, Audit log, a record, sharing a record and one session's attendance (the review panel already had one; it now uses the same component) |
| The avatar did nothing; signing out was only on Today | The avatar (top bar on a phone, the person's card in the laptop rail) opens the account menu: name, role, email, Security, Privacy, Sign out |
| On a phone, People rows ran past the card and cut off the status | The row's button took the full width beside the checkbox; it now takes what is left |
| The college mark read "SC" in the app and "CA" on the sign-in page | Both are made from the name shown beside them |

Tests: `e2e/navigation.spec.ts` (phone and laptop): the account menu shows the email, opens Security inside the app and signs out; back links and the browser's back button; a resize from 1280 to 390 px and back swaps the rail for the tab bar and keeps every row inside the card. Each failed before the fix.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The rail's person card is now a button named with the signed-in person's name, so a People test that clicked "the button named Synthetic" matched it too on a laptop: the locator is scoped to the page content (locator only, no assertion changed). Checked and fine: the forced steps still come before `/security`, sign-out keeps J5.7, every back link leads somewhere the role can open, dialog focus and target sizes |
| 2 | PASS | The locator fix checked; nothing else changed |

## 0B-h: pages fit a phone with large text, the app installs on dev, no blocked font (7 Dec 2026)

Found by Kishan on dev in DevTools' phone view (iPhone 16 Pro Max, 440 px), with the console open. Reproduced on dev with a test browser past Access in phone mode, as DevTools switches to it, without reloading.

| Found | Cause | Fixed |
|---|---|---|
| The phone view was cut off on the right: the heading on one line, the cards past the edge | With the browser's font size at Large (20 px) or Very large (24 px), a grid column grew to its widest card (435 px at 20 px on Today), and a phone browser widens the whole page to the widest box | The ten grids that set columns only on wider screens get a phone column that cannot grow (`grid-cols-1`); a long email on Today wraps; the tab pill row scrolls instead of overflowing (Catalogue at 24 px); the 6-digit code boxes shrink to share the row ("Confirm it is you" at 24 px) |
| The app offered no install on dev | The browser fetches the manifest without cookies; Cloudflare Access answered 302 to its login page | The manifest link asks for credentials (`crossorigin="use-credentials"`); prod has no Access and was not affected |
| Console: a font refused by the CSP | The build inlined one small font as a `data:` URL, which `font-src 'self'` refuses | Fonts stay files (`assetsInlineLimit`) |
| Console: Cloudflare's analytics script refused by the CSP | Cloudflare Web Analytics injects its beacon into every page of the zone | Not ours: the CSP already blocks it, so nothing is collected; Kishan turns automatic injection off in Cloudflare (steps given) |

Tests, each failing first on CI (`032333d`): `e2e/navigation.spec.ts` on the phone project sets the root font size to 20 and 24 px on six principal pages and expects the page to stay the phone's width (was 454 px on a 412 px phone); `e2e/performance.spec.ts` on the production build expects no CSP refusal on load (was the inlined font) and the manifest link to send credentials.

Checked on dev with the test browser: every principal, professor and student page at 440 px with 16, 20 and 24 px text; the professor and student pages already fitted.

### Not checked

- A real phone and the Android emulator (it needs 2 GB and the PC had 1 GB free). Installing the app on dev from a browser signed in to Access: Kishan checks it after the deploy.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | PASS | No problems. Checked: every responsive grid now has a phone column; the tab indicator scrolls with its row and the focus ring is not clipped; the manifest is same-origin and built from the host alone, so sending cookies with it exposes nothing, and prod is unchanged; fonts load on demand as files; both tests failed first on CI. Noted, not blocking: the OTP and email-wrap fixes and seven screens' grids rely on the dev check, not a test |

## 0B-i: older phones keep the tab bar, dates read as dates, no build-phase wording (9 Dec 2026)

Found while checking dev with the fictional college (44 people, labs and records) on the Android emulator (Chrome 113, an older phone's browser) and with a test browser past Access.

| Found | Cause | Fixed |
|---|---|---|
| On Chrome 113 the tab bar sat at the end of a long page (789 px down on Today, 2,420 px on My journal), seen only after scrolling to the bottom | Older browsers (Chrome before 117, Safari 16) give a container-query box layout containment, which makes it the frame of anything fixed inside it | The tab bar stays fixed but sits in a fixed box of its own outside the layout box; that box spans the screen, so its own container query matches the layout's. Bottom sheets were not affected (they render outside the shell) |
| The server's dates on screen: `2026-11-30` on a record, the academic screen, the journal, reviews and a session's attendance | Each screen printed the day as stored | One formatter (`apps/web/src/dates.ts`), spelled out so browsers and Node agree, in the app's existing style: `30-Nov-2026` |
| Semesters as a bare number: `1: …` on a batch, `(1)` after a subject | Same | "Semester 1" |
| A student's home said records "arrive as each part is built"; planning an outside activity said its attendance "comes in a later phase" (it works now) | Wording left from the build | Rewritten; a unit test keeps build-phase wording out of every message file |
| A submitted record showed drag handles on its ingredient lines | The read-only line drew the editor's grip icon | Removed from the read-only line |
| Cloudflare injected its Web Analytics script into every page (refused by the CSP, so nothing was collected) | Automatic Web Analytics setup on the zone | Pages are sent with `Cache-Control: no-cache, no-transform`, which Cloudflare honours by leaving them as written |

Tests, each failing first on CI (first commit of the PR): the tab bar stays at the bottom of a 600 px tall phone with every container-query box given layout containment, as older browsers do (`e2e/navigation.spec.ts`); the academic screen shows "Semester 1: 01-Aug-2026 – 31-Dec-2026" and no date in the server's form (`e2e/navigation.spec.ts`); a locked record shows its date as `dd-Mon-yyyy` and no grip handles (`e2e/records.spec.ts`); `apps/web/src/messages.test.ts`; `apps/web/src/dates.test.ts`; the page's `cache-control` (`apps/api/test/platform.int.test.ts`, the one changed assertion: `no-cache` became `no-cache, no-transform`, stricter).

Also done on dev, with Kishan's yes (9 Dec 2026): the six unused check-only accounts were deleted through the app (audited); their 15-day grace was brought forward on dev so the nightly erasure removes them.

### Not checked

- A real iPhone (Safari 16 is the other browser named above). A student's list of their own drafts from earlier labs: there is none (a gap in the spec, raised with Kishan, not built).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The rewritten welcome line on Today goes to everyone who is not the principal, professors included, and spoke of "your records and your chef's feedback": professors now get their own line (labs for their batches, records waiting for review), with a test that failed first. Also taken: the tab-bar test fails if it cannot find the box it simulates on and pins the bar to the bottom; the date test no longer makes cutting a timestamp intended; the design preview's comment is current. Checked and fine: the sticky bar on short and long pages and in the glass look, safe-area padding, landmark and tab order, dialogs in the top layer, every date call site gets a plain day, attendance for outside activities, the cache header only on pages |
| 1b | (CI) | The first fix made the bar sticky at the end of the page column. CI's accessibility sweeps then failed: axe counts tap targets under a sticky bar as crowded (a People row, a Privacy switch, the code boxes in the design preview), as it does not for a fixed bar, and an offline record test lost a line. The bar is fixed again, in its own fixed box outside the layout box; the tab-bar test now contains every container-query box, as older browsers do |
| 2 | PASS | The professor's line and the tightened tests checked. The fixed box: zero height so it blocks no taps, the bar lands at the bottom whether or not the browser contains it, the glass look, layering under sheets and dialogs, landmarks and tab order as on main, both design-preview frames. Noted, not blocking: on a desktop with classic scrollbars the box and the layout can differ by a scrollbar's width, so in the design preview's laptop frame at 1041 to 1056 px neither the bar nor the rail shows; phones use overlay scrollbars |


## 0B-j: deploys through SSM, no SSH (9 Dec 2026)

Kishan set up the AWS side (9 Dec 2026): GitHub as an OIDC identity provider, the roles `praxis-deploy-dev` (trusts `main`) and `praxis-deploy-prod` (trusts `v*` tags; to trust the `production` environment instead), and the IAM user `praxis-operator` for Claude. Fleet Manager shows the VM online.

| What | Evidence |
|---|---|
| GitHub's OIDC subject | The first Deploy run (9 Dec 2026) built and pushed the image, then the dev job could not assume its role: the repository uses GitHub's immutable subject (`repo:kodspot@<org id>/kodspot-praxis@<repo id>:…`), not the short form in the first trust policies. Kishan updated both trust policies; the immutable form is kept, since a renamed or recreated repository cannot pose as this one |
| The pipeline end to end | After Kishan made the GHCR package public (the image holds only the public repository's code; secrets stay in the VM's env files), the first Deploy run for `main` (`5853a4d`) succeeded: CI built the arm64 image, the dev job assumed its role through OIDC, sent `Praxis-Release-Dev`, and the VM pulled the image by digest, migrated, deployed and recorded the commit in `/opt/praxis/released/`. Prod still runs the image started by hand (0B-k), until its first release through the pipeline |
| The operator key | AWS refuses it on `Praxis-Release-Prod` (AccessDenied) and checks its input on `Praxis-Release-Dev` against the pattern (InvalidParameters for a bad commit), without running anything |
| SSM reaches the VM | A test command ran through SSM as root with the operator key (9 Dec 2026) |
| A release through SSM | The first version of this branch was released to dev through SSM before merging; it found that SSM runs `sh` (not `bash`). That version built on the VM; the review then moved the build to CI (below) |
| Production environment in GitHub | `production`: required reviewer Kishan, only `v*` tags |

How it works now (after review rounds 1 and 2; prod's document refuses an unreleased commit before fetching its code): CI's arm64 runner builds the image and pushes it to GHCR by digest; dev deploys it through the fixed SSM document `Praxis-Release-Dev` and records the commit as released only on success; prod (by hand, on a tag, typed confirmation, Kishan's approval) deploys only a recorded digest through `Praxis-Release-Prod`. A rollback pulls an earlier tag's image again by digest.

Tests: `scripts/release.test.ts`: both scripts refuse a wrong environment, anything but a full commit hash, and for dev anything but a GHCR image by digest, before touching the VM; prod refuses a commit dev never deployed successfully.

### Not checked

- ~~The workflow itself, GitHub's OIDC token, the `workflow_run` trigger and the GHCR package's visibility~~ Checked 9 Dec 2026 (rows above).
- The prod route (the prod role's policy and trust, `Praxis-Release-Prod`), a rollback, and pruning beyond five folders and ten images: never run yet.

### Open items

| Item | Who |
|---|---|
| ~~Create the two SSM documents; limit each deploy role to its own; the prod role to trust the `production` environment~~ Done 9 Dec 2026 (Kishan); the trust policies use GitHub's immutable subject | Kishan |
| ~~Remove the temporary SSH rule once a release through the pipeline has worked~~ Done 9 Dec 2026 (Kishan), recorded in 0B-t | Kishan, then Claude records it |
| ~~Decide how hard the prod gate should be against this PC~~ Done 9 Dec 2026: Kishan chose ask rules, added to `.claude/settings.json` (tags, workflow runs, deployment approvals and environments, the prod release, `aws`, SSM and `ssh` commands) | Kishan |
| ~~Remove the round-one local images~~ Done 10 Dec 2026, with 18 GB of old build cache (disk 74% to 26%); `infra/release.sh` now clears build leftovers itself. Was: remove (`praxis:<commit>`, `praxis:<date>`) from the VM, except `praxis:d667d27…`, which prod runs and which becomes its rollback target: keep that one until prod runs a GHCR image and that release has held | Claude |

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The ask rules in `.claude/settings.json` miss every real prod route: left to Kishan (an agent does not change Claude's permissions), recorded as an open item. 2. Prod checked that dev built the image, not that dev's deploy passed: dev now records the commit only after a successful deploy, and prod requires it. 3. Pruning could break a rollback: images now come from GHCR by digest, so any version can be pulled again. 4. Building on the VM ran uncapped beside prod: CI builds the image on GitHub's arm runner (ADR-0016's own plan). 5. `AWS-RunShellScript` let the deploy roles run anything as root: two fixed SSM documents, one per role, parameters checked by pattern; the operator key is recorded as an accepted risk. 6. The account ID could show in public logs: masked. 7. `src` switched before the deploy succeeded: moved after. 8. No test for prod's refusal: added. 9. Docs out of date: RUNBOOK, ARCHITECTURE, QA rewritten, the local key path removed |
| 2 | FAIL | 1. Prod's check ran in the code being deployed, so a tag on a commit that never passed dev (or a fork's commit) could bring a script that skips it: prod's document now refuses an unreleased commit before fetching anything. 2. The approval was described as a control: the ADR now says it is a human checkpoint against this PC, and the decision is an open item for Kishan. 3. RUNBOOK section 4 did not record the deploy setup: item 9 now does, with placeholders for account numbers. Also: SECURITY.md says the deployed arm64 image is not scanned separately; the old local images will be removed |
| 3 | PASS | Prod's document refuses an unreleased commit before fetching any of its code; the ADR, SECURITY.md, RUNBOOK section 4 and the open items match. Not checked until Kishan's console steps and the merge: the policies and documents as created in AWS, the GHCR package's visibility, and the workflow end to end |
| 3b | (CI) | Semgrep blocked checking out `workflow_run.head_sha` (dangerous when a fork's pull request triggers the run). The dev job now uses main's own copy of the helper; the build job must build that commit and runs only after a push to main, so its one checkout is marked reviewed with the reason beside it |

## 0B-k: production started, the demo college, ask rules (9 Dec 2026)

| What | Evidence |
|---|---|
| Prod tunnel | `praxis-prod`, routes `praxis-kle`, `praxis-demo` and `praxis-admin.kodspot.app` to `http://api:3000`, four connections in Mumbai. The token went to the VM over SSH into `tunnel.env` (root-only), never printed |
| Prod secrets | `init-env.sh prod` (random values), the real Turnstile keys from Kishan's widget `praxis-prod` (added over SSH, never printed), and Web Push (VAPID) keys made on the VM for prod and dev |
| Prod started by hand, with Kishan's approval (9 Dec 2026) | `deploy.sh prod` with the image dev ran (`praxis:d667d27…`): first full backup, migrations, every service healthy, 2.4 GB of memory still available. `/healthz` and `/readyz` answer 200 on all three hosts, with the CSP and HSTS headers |
| Super-admin host | Cloudflare Access application `praxis-admin` (Kishan only, Cloudflare one-time PIN, 12-hour session): `praxis-admin.kodspot.app` answers 302 to the Access sign-in; the college hosts stay open |
| Demo college on prod | `tenant:create`: KLE Hotel Management, slug `kle-demo`, host `praxis-demo.kodspot.app`, Kishan as principal. The one-time password was written to a root-only file over SSH, copied to Kishan's key folder without being shown, and deleted on the VM |
| Ask rules | `.claude/settings.json` asks Kishan before pushing or creating version tags, `gh workflow run`, `gh api` on pending deployments and environments, anything naming the prod release, `aws` and SSM commands, and `ssh` (his decision, 9 Dec 2026) |

### Not checked

- Kishan's first sign-in on prod (his step). Signing in from a phone on prod, and installing the app there.
- Prod's first release through the pipeline (a `v*` tag, the typed confirmation and Kishan's approval).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1 to 3. The ask rules missed forms of the same routes (`gh api graphql` and `dispatches`, `gh run rerun`, tags through refspecs, `--follow-tags` or `git -C`, the runner by full path, quoted `deploy.sh` paths, `admin.sh prod`): added, the operator's scripts renamed `praxis-ssm…`, and the ADR calls the rules a speed bump, not a barrier. 4. The approved hosts were not in the ADRs: ADR-0023 amendment, with ADR-0010, ADR-0005, ARCHITECTURE and RUNBOOK section 4 following. 5. Removing the old images would delete prod's rollback target: `praxis:d667d27…` is kept until a GHCR release has held. 6, 7. Stale QA items and ADR wording: corrected |
| 2 | FAIL | RUNBOOK said prod already ran through the pipeline; two "later" rows still named `<college>.kodspot.app`; ARCHITECTURE called all of prod public: all corrected. `gh api *graphql*` widened; the naming rule for the operator's scripts recorded where later sessions read it |
| 3 | PASS | The round-2 fixes checked; nothing new |


## 0B-l: authenticator set-up finishes; sheets keep their close button (9 Dec 2026)

Found by Kishan on dev and on prod's demo college.

| Found | Cause | Fixed |
|---|---|---|
| Security opened from the account menu: after the backup codes, Done did nothing until he left the page and came back | The page had nothing to return to: Done refreshed the session data and waited for a caller that only the forced sign-in step has | Done brings the page back with "Authenticator app added"; the page then says the app is set up instead of offering it again (a second set-up is refused by the sign-in library, which the old form showed as a misleading "password failed"; `/api/me` carries `authenticatorApp`). The confirmation is announced (`role="status"`) and takes the focus |
| On a long sheet such as "Add a dish", the close button scrolled away with the form | The whole sheet scrolled, title and close button included | The title row stays put and only the content scrolls, in all 23 sheets |

Tests, each failing first on CI: `e2e/navigation.spec.ts`: a principal sets up an authenticator app from Security (the key under the QR code gives the 6-digit code, RFC 6238), Done returns to the page, which says the app is set up and no longer offers it; on a 480 px tall phone, "Add a dish" scrolled to its end keeps its close button on screen.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | PASS | No blocking problems: the forced sign-in step still moves on, a passkey-only user still gets the form, the `users` read runs in the caller's college. Taken from the notes: the confirmation is announced and focused, the sheet's first control keeps its whole focus outline, and the QA reason corrected. An older bug found on the way (locking an account leaves `two_factor_enabled` set, so a reopened staff account meets a second step it can no longer pass) is fixed in its own slice, test first |


## 0B-m: locking an account also clears its authenticator flag (9 Dec 2026)

Found in review of 0B-l. `account:lock` (the incident response for a taken-over account) deleted the person's authenticator app but left `users.two_factor_enabled` set. After `account:reopen`, a staff member who had an app signed in with the one-time password and met a second step asking for the app the lock had removed, with no backup codes left; and since the flag said "set up", they were never offered a new one. The lock now clears the flag with the factor, as erasure does. The incident runbook's promise ("the person signs in with the one-time password and sets a new password and MFA") holds again.

Test, failing first (local run: `/api/me` answered 401): `apps/api/test/incident.int.test.ts`, a professor with a real authenticator app (set up through the API) is locked and reopened, signs in with the one-time password, gets a session, and is asked to set up a second step. The earlier test missed it because it inserted the factor row without the flag.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | PASS | The audit entry still counts the removed factors; only the lock and erasure delete authenticators, and both now clear the flag; every reader of the flag expects false once the factor is gone; `reopenAccount` needs nothing more; the test proves a real session with `/api/me`. Noted: a dev account locked before this fix keeps the stale flag until it is locked again |

## 0B-n: an invitation to install the app (9 Dec 2026)

Kishan asked (9 Dec 2026) that anyone opening the app be invited to install it, on the first page and again after signing in, with "Not now" not losing it for good.

- The sign-in screens show a card under the form, and Today shows one above its cards. "Not now" lasts 14 days, separately in each place, so putting it off on the sign-in page does not hide it in the app.
- The account menu has "Install the app" while the app can still be installed.
- Chrome on Android and laptops: the card's Install button opens Chrome's own install dialog (the offer is kept from the moment the page starts: `apps/web/src/install.ts` is loaded with the first screen, so an early offer is not missed, as it could be when it was loaded with the notifications code).
- iPhone and iPad (Safari has no install dialog): the card and the menu show the three steps (Share, Add to Home Screen, Add).
- Once installed, nothing shows inside the installed app. (In a Safari tab after Add to Home Screen the steps still show: Safari cannot tell the app was added.)
- A browser that blocks site data keeps "Not now" until the page reloads; nothing breaks.

Tests, failing first (local run on the phone project), passing after: `e2e/install.spec.ts`: Chrome's offer shows the card on the sign-in page, "Not now" hides it there, it shows again after signing in, the account menu offers it, and Install uses the offer and removes the card; an iPhone's Safari shows the steps, "Got it" hides them, and the account menu shows them after signing in; axe runs with the card and with the menu open. `apps/web/src/install.test.ts`: the 14 days, and storage that throws or is missing.

### Not checked

- A real install on Android Chrome and on an iPhone: on prod, after the next release (Kishan's iPhone check).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The announcements test's iPhone step now found the install steps twice (the closed account menu holds them too): its locator looks in the page itself (`getByRole('main')`), the assertion unchanged. 2. Reading `localStorage` while rendering would break the sign-in page in a browser that blocks site data: guarded, with an in-memory fallback, and unit-tested. 3. The card's buttons removed themselves with the focus: focus goes to the page heading, and the menu's Install closes the menu, which hands focus back to its button. 4. axe now runs with the card and with the menu open, and the iPhone menu's steps are tested. Also taken: copy that fits laptops and newer iPhone layouts, no empty gap when the card is hidden, the Safari-tab caveat in the notes, and the storage keys in `asvs-status.json` |
| 2 | PASS | The four round-1 problems checked. Taken from the notes: the unit test now reloads the module before reading "Not now" back (so the saved timestamp itself is tested, with a 15-day check), the browser test checks the focus lands on the heading, and `asvs-l2.md` matches `asvs-status.json` |

## 0B-o: the catalogue in Excel (9 Dec 2026)

Kishan asked (9 Dec 2026) for the ingredients and dishes to come in from Excel, with a template an AI tool can fill, and to go out to Excel so next year's changes can be made in the file and brought back.

- The Catalogue screen has an Excel button for editors (the principal, or a professor with the grant). Its sheet offers:
  - **Download the template**: the Ingredients and Dishes sheets with only their column names, and a "How to fill" sheet: each column explained, the rules for importing again, a small worked example (four ingredients, one dish), and the unit codes. The example lives only on that sheet, so a template sent back unfilled adds nothing.
  - **Export the catalogue**: every active ingredient and dish in the same columns, one row per ingredient line.
  - **Choose a filled file**, then **Check the file**: a dry run that says how many ingredients and dishes are new, updated or already there, and lists each row with a problem by sheet and row number (the row Excel shows). Rows with a problem are skipped; a dish with one bad line is not created half-made.
  - **Update what is already there** (off by default): off, an ingredient with the same name or a dish with the same code is left as it is; on, it is changed to match the file. An unchanged item counts as "already there", so an export imported back changes nothing.
  - **Import**: needs a passkey or code check from the last 10 minutes, as the people import does. Each change is audited as if made on the screen, by the person who imported, and the run is kept in `import_runs` with their id.
- The workbook is read in the browser and sent as CSV text, so the server parses no Excel files. Both libraries (`read-excel-file` 9.3.20, `write-excel-file` 4.1.1, MIT) load only when used. Files over 5 MB, sheets over 5,000 rows or the server's 400,000 and 500,000 characters, and a request over 1 MB, are refused with a plain message.
- With "update" on, every column of the template must be there: a sheet missing one (an AI tool leaving out Mise en place, say) is refused with the columns named, instead of emptying that field in every item it matches. A Dishes sheet always needs Ingredient, Quantity and Unit.
- The import gathers its audit entries and writes them together at its end; a check writes none. The first entry locks the college's audit chain until commit, so before this every other audited write in the college (a record submitted, a mark) waited for the whole file.
- Measured on the PC at the cap (5,000 ingredients and 500 dishes of 10 lines): a check 11.8 s, the import 12.7 s; the same file again with "update" 9.2 s, everything "already there". The VM is slower; Cloudflare allows 100 s.
- The super-admin CLI gains `--update` and reports updated counts. A file without its column names is now a 400 with the missing columns named, not a server fault.

Tests, the integration ones failing first (404) on the local stack, all passing after:

- `apps/api/test/catalogue.int.test.ts`: a check then an import; the export holds what was imported and imports back unchanged; an edited export (more rice, a new alias) is left alone without "update" and brought in line with it; the dish's audit trail reads created, updated. A file without its columns is a 400 naming them. College B's ingredient is in B's export and never in A's. A student is refused both routes; an editor whose check is over 10 minutes old may check but not import.
- `apps/web/src/catalogue-excel.test.ts`: cells to CSV (commas, quotes, a line break in a cell, numbers, dates, empty rows keep their row numbers); the sheets found by name in any case; the template's example only on the guide sheet; a dish written one row per line.
- Round 1 of review added, each failing first where the code was wrong (local run): update mode refuses a sheet missing Aliases or Ingredient and leaves the dish and ingredient as they were; a quantity from a formula (0.30000000000000004, kept as 0.3) and a portion of 0.333333 count as unchanged, and a name changed only in case is applied; a check writes no audit entry and the chain checks whole after an import (this one passed before the change and guards it); the Excel sheet shows the units' error state with Try again (`e2e/catalogue.spec.ts`).
- `e2e/catalogue.spec.ts` (phone and laptop): the principal downloads the template (three sheets, the column names), uploads a filled workbook with one bad row, sees the counts and the problem row, imports, exports (the new dish line by line) and finds the dish in the list; axe with the sheet open and with the report.

### Not checked

- A workbook saved by Google Sheets or LibreOffice (only files written by the library were tested); dates typed into number columns are reported as problems, not converted.
- A real AI tool filling the template.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. With "update", a sheet missing a column emptied that field (a missing Ingredient column deleted every line of every matched dish): every template column is now required in update mode, and Ingredient, Quantity and Unit always for dishes. 2. The whole file ran holding the college's audit chain lock, and a check took it too: entries are gathered and written in one go at the end, none for a check, and a sheet is capped at 5,000 rows (timings above). 3. A rounded quantity or portion counted as a change on every run, and a change of case in a name was never applied: compared as the database keeps them, and the name compared. 4. The screen counted characters against a limit in bytes: the request's bytes are checked too. 5. The sheet had no error state for the units: added, with Try again. 6. ASVS V5.2.3 said the app accepts no compressed files: it now says the .xlsx is unzipped only in the person's browser |
| 2 | FAIL | The six round-1 findings checked (the batched entries keep the chain whole: a row-level BEFORE trigger sees the rows the same statement inserted before it). 1 new: "split it into two files" could cut a dish in two, which then keeps only part of its lines: both messages now say to split between two dishes, and the How to fill page says to keep a dish's rows together. Also taken: `updateIngredient` no longer locks the row it reads (`lockNames` already lets one change through at a time), so an update-mode import does not hold up students' record lines that use those ingredients |
| 3 | PASS | The split advice checked in both messages and the How to fill notes. Without the row lock nothing races: every writer of an ingredient's names takes `lockNames` first (the screen, the import, and the ingredient-request merge), the archive route writes only the status under its own lock, and the read after `lockNames` sees the previous holder's committed change. Noted: the server's row-cap message, shared by both sheets, mentions dishes for the Ingredients sheet too; harmless |

## 0B-p: people in Excel (9 Dec 2026)

The second half of Kishan's Excel request (9 Dec 2026): people come in from Excel as well as CSV, and the list goes out to Excel.

- People's button and the screen are now "Import and export". The screen offers **Download the template** (a People sheet with the columns, and a How to fill sheet: each column explained, two made-up example rows on example.com, and the college's programmes with their batches) and **Choose an Excel or CSV file**. A workbook is read in the browser: its People sheet, or its only sheet, appears as rows in the box, as a CSV file does, and is checked and imported as before. A date of birth typed as an Excel date is read as that day. Unlike the catalogue template, this one does not suggest an AI tool: it holds students' personal data.
- **Export to Excel** (principal only): everyone in the college except erased people, in the same columns plus Status. Dates of birth are never exported; that column stays empty. It needs a passkey or code check from the last 10 minutes, as other data exports do, allows 10 an hour, and is audited as `people.exported` with the count only.
- A row whose email is already someone's in the college is now "Already here" whatever else it says. An exported list (no dates of birth) with new people added at its end comes back with only the new rows to import, not a red row for every student already here.
- A file may hold 5,000 rows (it was 1,000), so a whole college's export goes back in; an import still adds at most 1,000 new people, the class-list size its one transaction was sized for. Everyone the file names who is already here is found in one query.
- The Excel code shared by both screens moved to `apps/web/src/excel.ts`.
- Found on the way: the academic screen's browser test looked for "Semester 1: 01-Aug-2026 – 31-Dec-2026" anywhere on the page, so it failed on any second local run, or against live dev, once an earlier run's batch had the same semester. It now looks inside its own batch; the assertion is unchanged.

Tests, the integration ones failing first (404) on the local stack, all passing after:

- `apps/api/test/people.int.test.ts`: the export holds a student with their URN, programme code and batch, and a professor, and nothing about birth dates or age; it is audited with the count. The exported list, as CSV with a new student added at its end, checks as everyone already here, no errors, and the new row new. A professor is refused; college B's student is not in A's export; a check over 10 minutes old is asked for again. The existing CSV import test is unchanged and passes.
- `apps/web/src/people-excel.test.ts`: the People sheet found by name, or a workbook's only sheet, and nothing when neither; the export row with the date of birth empty; the example kept off the People sheet.
- `e2e/people.spec.ts` (phone and laptop): the principal downloads the template, uploads a workbook whose date of birth is a real Excel date, sees the row as new, imports it, and exports the list: the new person is in it with an empty date of birth. axe on the screen.

### Not checked

- Workbooks saved by Google Sheets or LibreOffice.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | Nothing exposed: the export's fields, college scoping, erased people left out, the count-only audit, string cells only (no formulas) and the "already here first" rule (lower-case emails, scoped to the college, writes nothing) all checked. 1. A college over 1,000 people could not import its own export: the 1,000-row cap now counts only new people, with 5,000 rows a file, and the lookup of people already here is one query. Test, failing first (400): 1,001 rows of someone already here check fine; 1,001 new people and 5,001 rows are refused with the limit named. 2. "Repeated in this file", moved ahead of the new rule, had no test: a new person twice, someone already here twice and a URN under two emails are now tested (passing before and after) |
| 2 | PASS | Both round-1 fixes checked: a file over 5,000 rows is refused before any row is read; the one lookup of people already here is scoped to the college and skips empty emails; the 1,000-new-people limit is checked inside the import's transaction before anyone is added or audited, so one import still adds at most 1,000; 5,000 emails in one query are well inside Postgres's limits |

## 0B-q: profiles (9 Dec 2026)

Item 4 of Kishan's list (9 Dec 2026), first half: the profile fields. Pictures (avatars, a photo with consent) follow in their own slice.

- **Profile** in the account menu: gender, phone, a parent's or guardian's name, relation and phone (students only), and blood group. Phone numbers keep their digits and a leading +.
- **Settings → Profiles**: the principal sets each group to required, optional (the default) or hidden.
- **Required** is asked of students: one missing a required group sees "Complete your profile" after the privacy notice, before anything else, and the server refuses a save that leaves it empty. Staff may fill the same fields in but are never stopped: otherwise the principal would be the first one stopped, the moment they asked for something. (Found by the browser test: the first build asked staff too, and the principal met the screen as soon as they saved.)
- **Hidden**: neither asked for nor shown to anyone, and a save cannot change it; what was given is kept and shows again if the field is asked for again.
- **Blood group** can be given as "Not known", so a student who does not know theirs is never stuck and never guesses (it is shown to staff for emergencies).
- **The privacy notice** now names the profile data, who sees it and why, and its version moved to 2026-12-09: everyone accepts it once more at their next sign-in (the legal draft `docs/legal/privacy-notice.md` has the same row).
- **Privacy and Your rights stay open** from "Complete your profile", which links to them: someone who cannot or will not give something can still ask, correct or complain. If the college stops requiring a field meanwhile, the screen offers Continue.
- **Who sees a profile**: the person, the principal (on the person's sheet), and the professors who teach the student (a professor can now open a student's sheet, read only, showing just the profile). Not other students, and not another college.
- Changes are audited as `profile.updated` with the names of the fields, never their values; the settings as `settings.profiles_changed`.
- Stored in `user_profiles` (migration `20261209090017_profiles.sql`) under the college's row-level security. Erasure deletes it at once (not archived: a hold needs none of it), and the data bundle includes it, a hidden field's value too.
- The settings store takes text values now (`required`, `optional`, `hidden`), next to its true/false and number ones.

Decisions taken, for Kishan to change if he wants:

1. Hiding a field keeps what people gave (reversible). The other way: hiding erases those values, after a warning.
2. Professors see the profiles of the students they teach, for an emergency in the kitchen. The other way: the principal only, or only the guardian's phone and the blood group.
3. Required applies to students only.

Two questions added for the lawyer (PRIVACY.md 14 and 15): blood group is health information; a guardian's contact is the data of someone who is not a user.

Tests:

- `apps/api/test/profiles.int.test.ts`: empty and optional to start; a student fills everything in, the phone numbers normalised, and the audit entry holds field names only; a bad phone and a value outside the lists are refused; required phone and guardian are asked of a student, the save refused field by field until complete, never of a professor, who also cannot store a guardian; a hidden blood group reads as empty, a save leaves it untouched, and it shows again; only the principal changes the settings, audited; the principal and the student's professor read the profile, another professor gets 404, a classmate 403, another college's principal 404.
- `apps/api/test/removal.int.test.ts`: the erased student had a profile; nothing of it is left in any table (the guardian's name added to the search). `apps/api/test/bundle.int.test.ts`: the bundle holds the profile, a field the college hides included. Both checked against the change: with the erasure line or the bundle line taken out, the three tests fail.
- `e2e/profiles.spec.ts` (phone and laptop, in the second synthetic college so the main one never asks anyone for anything while it runs; the settings go back to optional in a `finally`): the principal makes phone and guardian required and carries on; a new student is asked, sees each field required when continuing with nothing, fills them in and reaches Today; later changes the blood group from Profile; the principal sees all of it on the student's sheet. axe on the settings, the gate and the profile page.

### Not checked

- A professor opening a student's sheet in the browser (the API is tested; the sheet shares the principal's profile panel).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | Isolation, who reads whose profile, hidden groups, the settings type change and erasure held up. 1. The privacy notice did not name the new data: it does now, and its version moved so everyone sees it again. 2. A required blood group had no honest answer for a student who does not know it: "Not known" added (the migration had run only on the PC, so it was rolled back and changed there). 3. The profile step blocked Privacy and Your rights: both stay open and are linked from it; and a step with nothing left to ask offers Continue. 4. Two saves the tests relied on were not checked: they are, and new tests cover a professor whose teaching ended (404), a hidden field and a non-student's guardian blanked for staff, and "Not known" meeting a requirement; the browser test follows the link to Privacy and back. 5. PRIVACY.md's "What erased means" (the profile goes at once, even with the hold: for the lawyer), the bundle's class list in DATA_MODEL, and the bundle's own text (it holds the guardian contact the person gave) are updated |
| 2 | FAIL | The five round-1 fixes checked (editing the migration was sound: it never ran on a shared database, CI migrates a fresh one each run and deploys go only from main). 3 new, all fixed: the profile step let any address starting with `/rights` through, though only `/rights` opens the screen (now the same exact test); DATA_MODEL's blood group values and SPEC J1.11 now include "not known" and the open Privacy and rights |
| 3 | PASS | The three round-2 fixes checked: every address that passes the profile step lands on Privacy or Your rights, never Home; DATA_MODEL and SPEC J1.11 match the code |

## 0B-r: pictures (9 Dec 2026)

Item 4 of Kishan's list, second half: "the principal chooses avatars only / avatars + optional photo / photo; consent rules always apply (own consent; a parent's recorded consent for under-18s; removable)".

- **Settings → Pictures**: avatars only, avatars or a photo with consent (the default), or photos only. Without a picture, initials show as before.
- **Profile → Your picture**: an avatar from 16 food emoji (food, not faces: no gender or skin tone is assumed; emoji every phone since 2017 draws), and, where photos are allowed, the consent switch "I agree to show a photo of me", then Choose a photo, Choose another photo and Remove the photo.
- **The photo's consent** is a new optional purpose, `profile_photo`, with the others on the privacy screen and in the parent's letter (the legal draft has its tick box). A student under 18 sees "Your college needs a letter from your parent" until the principal records one that covers it.
- **Shown** beside the person's name (the People list, the account menu) to the person, the principal and the professors who teach them, only while the consent holds: it is checked each time the picture is worked out, so a withdrawal, or an 18th birthday the student has not consented on, takes it off every screen at once. A withdrawal also marks the photo deleted; the nightly job removes the file and the row.
- **Kept**: the phone shrinks the photo to 1024 px and sends it as base64 JPEG, as a selfie is; the server decodes it again in the photo queue and keeps one 512 px square with no metadata (`profile_photo` media under `profile-photos/`). A new photo replaces the last, whose file goes at once; Remove deletes the row and the file at once.
- **Erasure** deletes it with the person's other files (not held); the data bundle has it under `profile-photo/`, with the avatar in the profile.
- Audited: `picture.avatar_changed`, `picture.photo_set`, `picture.photo_removed`, `settings.pictures_changed`; never the image.

Tests:

- `apps/api/test/pictures.int.test.ts`: an avatar picked, shown in `/api/me` and the People list, an unknown one refused; a photo refused without consent, kept as a 512 px square with no EXIF, replaced (the old file gone), refused when it is not an image, removed (row and file gone); shown to the principal and the student's professor, 404 to another professor, 403 to a classmate; withdrawn consent takes it off at once and the night removes the file and row; a student under 18 locked until the principal records a parent's letter covering `profile_photo`; avatars only, photos only and both, each refusing what it does not offer; only the principal sets it; audited.
- `apps/api/test/removal.int.test.ts`: an erased student's profile photo file is gone. `apps/api/test/bundle.int.test.ts`: the bundle holds the photo.
- `e2e/pictures.spec.ts` (phone and laptop): a student picks an avatar, switches consent on, chooses a photo and sees it; the principal sees it on the student's row in People; the student switches consent off and the photo goes from both, the avatar back. axe on the profile page with the photo.

### Not checked

- A real phone camera photo, and an iPhone's HEIC in particular: the phone usually shrinks it to JPEG first; one it cannot read reaches the server, which refuses HEIC it cannot decode, as for dish photos.
- The 18th-birthday case end to end (the rule is the privacy screen's own, tested there; the picture uses it each time).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | Consent rule, who sees whose photo, the upload's safety, erasure, purge, bundle, CSP and the migration held up. 1. A photo could stay stored after its consent stopped holding (an 18th birthday on a parent's letter alone, a corrected date of birth, a withdrawal racing an upload), and Remove showed only while consent was on: Remove now shows whenever a photo is kept; the upload asks for consent again inside its transaction; the student's own consent is recorded with their upload (so "own consent, and a parent's letter under 18" both hold, and 18 does not end it); the night marks any shown photo whose consent no longer holds, and purges it. 2. A file the store failed to remove after replace or remove was left with no row: a new photo's row is written (pending, due within the hour) before its file, old photos are marked deleted rather than dropped, and what cannot be removed at once the night removes. 3. Photos were cacheable: now `private, no-store`, as selfies; lists load them lazily so 200 rows do not meet the session's rate limit. 4. Status changes now go into `status_events`. The one consent rule (`purposeState`) moved to the shared package so the nightly job uses it too. Tests added with the fixes (not run against the old code): own consent recorded with a minor's upload and the photo standing at 19; a lapsed photo hidden at once, removable with consent off, and cleared by the night with its status trail; a store failure leaving the file for the night with its row; `no-store` and no ETag; the withdrawal in the status history |
| 2 | PASS | The four round-1 fixes and the own-consent change checked: no file without a row, the night as the backstop for a withdrawal landing between the upload's check and its commit (the photo is hidden meanwhile), pending rows reach no view, count or bundle, no-store, the status history. Taken from the notes: PRIVACY.md 5.6 now says a photo uploaded before 18 stands, its own consent recorded with it |

## 0B-s: the principal's dashboard (9 Dec 2026)

Item 5 of Kishan's list: a principal dashboard with analytics.

- On the principal's home screen, above the cards they had: "Your college at a glance".
  - Six figures: students (and those not signed in yet, or the batches), professors (and those not signed in yet, or today's sessions), records this week, waiting for review (and the oldest wait), attendance over the last 30 days, and the median days to review over the last 30 days.
  - Records submitted week by week, 8 weeks, as columns: the tallest and this week labelled, each week's value on hover and keyboard focus, and all of them in "Show as a table".
  - Needs a word: records waiting more than 7 days for review, invite emails that failed or bounced, and students under 75% attendance over at least 4 sessions, with Open reviews and Open people.
  - Attendance by batch, lowest first, the first 8 and a count of the rest; the dishes cooked most in 90 days. Both as named bars with their figure printed.
- Attendance counts, for each session in the last 30 days that had an attendance window, every student in the batch on that day: present and late count as there, no entry as not there, excused is left out of both.
- Worked out in the database in one answer (`GET /api/dashboard`); a new permission, `reports.read`, the principal's by default (synced into existing colleges' principal role at deploy, as new defaults are).
- Charts follow the dataviz rules: one hue, the college's own accent (its contrast against the card checked in light and dark; the accent is contrast-checked when a college sets it), bars at most 24 px with rounded data ends, hairline grid, no legend for one series, values in a table. New small components in `packages/ui`: `StatTile`, `ColumnChart`, `MeterList`. The dashboard is its own chunk, loaded after the home screen.
- Looked at as rendered (laptop and phone screenshots of the shared test college): a college with many batches made the batch list run on, now the 8 lowest first; the batch bars did not line up when a figure was shorter, now aligned.

Tests:

- `apps/api/test/dashboard.int.test.ts`: in a fresh college with known data, every figure: 4 students and 1 invited, 1 professor, 2 batches, 1 session today (a cancelled one and sessions not yet held do not count), an invite that bounced; 3 records across the 8 weeks with this week's last, 2 waiting, 1 overdue, the oldest 10 days, a review turnaround of 2 days, the dish cooked most; attendance 8 of 11 (72.7%), by batch 70% and 100%, one student named at 25% of 4 sessions; another college's student not counted; a professor and a student refused.
- `e2e/dashboard.spec.ts` (phone and laptop): the principal sees the six figures, the 8 columns (one focused), the table; axe; a professor's home has no dashboard.

### Not checked

- Speed on a college with years of records (the queries use the tables' indexes; not measured).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | Tenant isolation, the permission, the test data and the chart's accessibility held up. 1. Amending a signed-off review moved its sign-off time, so the median review days grew and old reviews came back into the sample: the turnaround is now from the status history, last submission to the first sign-off (written once). 2. "Open reviews" led the principal to a queue they may not use (`records.review`): shown only to those who may; otherwise "Open sessions". 3. A student who moved batch this month was judged per batch (missed, or listed twice): attendance under 75% is now worked out per student across their batches, named by their batch now. 4. Returning a record cleared its submission time, so past weeks changed: submissions now come from the status history, counted in the week they happened. 5. SECURITY section 12 had no dashboard table: added, with the rule that `reports.read` stays the principal's. Also taken from the notes: sessions whose attendance was marked by hand now count, and one whose window is still open does not; the list of students says how many more there are; the figures are worked out on one database connection in turn, not nine at once from a pool every college and every scan shares; a test on a fixed clock puts submissions on either side of midnight in India in the right weeks. Tests (written with the fixes; the amended-review one would have read 5 days with the old query): a returned record still counted, an amended review not moving the median, a student moving batch named once at 0% of 4, a hand-marked session counted, an open window not, the fixed-clock weeks |
| 2 | PASS | The five round-1 fixes and the notes taken checked, each with a test that catches it coming back. For later: the weeks and turnaround queries filter the status history on an expression of `at`, so each load reads the college's whole record history; fine now, and if it grows slow, filter on `at >=` the week's start as a timestamp and index `(tenant_id, entity_type, to_status, at)`. A hand mark made before a session's window opens counts the session as held until then |

## 0B-t: the demo college's academy (9 Dec 2026)

Item 6 of Kishan's list: fill the demo college (praxis-demo.kodspot.app) with a full fictional college, so he can show it as principal, professor and student.

- `admin.sh <env> demo:fill --host … --professor-email … --student-email …` (RUNBOOK section 9). Only a college whose slug ends in `demo`, only while it has no programmes; one transaction.
- What it makes, from the academy made for dev on 7 Dec (every name made up): 61 ingredients and 14 dishes through the catalogue's own rules; 3 programmes, 4 batches with their terms, their subjects; 8 professors teaching their batches; 36 students (dates of birth kept only for those under 18); 14 sessions from two weeks back to a week ahead, dated from the day it runs. Sessions already held have their attendance (a closed window; about 8% absent) and records: older ones mostly reviewed with marks and feedback, last week's mostly waiting, a few drafts, with the status history the dashboard reads.
- The fictional people are on `<college>.example.com`: active, a password no one knows, no email ever. The two addresses given (Kishan's own, 9 Dec 2026) are added as the principal adds anyone: an invite email each, a professor teaching the 2025–29 batch and a student in it with the same history as the class.
- Prod's worker never sends to a reserved address (`example.com` and its subdomains, `.example`, `.invalid`, `.test`, `.localhost`): recorded as failed with the reason, not retried, so a fictional person's password reset cannot bounce. Dev and the PC still send to Mailpit or the test inbox as before.
- Announcements are left out: the inbox fills from a job when one is published, so posting one live shows it.

Tests: `apps/api/test/demo-fill.int.test.ts`: refuses a college that is not a demo; fills one with the counts above, more than 100 records, invites only for the two real addresses (lower-cased), some dates of birth and not all, and a dashboard with records week by week, reviews waiting, attendance above 80% and five dishes; refuses a second fill. `apps/worker/src/mail-transport.test.ts`: the reserved addresses, and real ones (including `example.co.in`, `myexample.com`) left alone.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | Prod safety (demo slug, empty college, one transaction), tenant scoping, the fictional data and the reserved-address regex held up. 1. Records carried the professor's name as the student's sign-off, none came in late, and the dish's cooking time and temperature were not copied: each submitted record now has its student's own sign-off, most come within the session's upload window and about one in ten after it (flagged late), and the dish's time and temperature are copied. 2. Attendance and reviews lacked their history: each entry begins as a scan (`present`, its event at the scan), late and excused are the professor's corrections afterwards (reason, `corrected_by`, an event and an `attendance.corrected` audit entry), and each sign-off has its assessment event. 3. Terms had fixed 2026 dates while sessions move with the fill day: terms now run from 120 days before to 45 after the fill day; session times are the college's own time zone. 4. The reserved-address guard had no behaviour test: added in the worker's email tests. 5. The invites and people made through `onboard()` were audited as the principal: `onboard()` takes who the audit names, the platform here, while the principal still requests the invite. 6. The two addresses were not validated: parsed as anyone added is (lower-cased); a test refuses one that is not an address, and caught that the professor's had not been changed at first. Tests added: sign-offs, lateness and copied times; every entry's history and every correction's reason; every sign-off's event; the platform in the audit; a fill in March 2027 with every session inside its term; a bad address refused; the guard records failed, sends nothing, throws nothing, and sends as before when off |
| 2 | PASS | The six round-1 fixes checked: sign-offs, lateness from the session's own upload window, copied times; scans then corrections with their events and audit; sign-off events; terms around any fill day and start times in the college's zone; the guard's behaviour tested; the platform audited while the principal still requests the invite; both addresses parsed inside the transaction. To check at run time on prod: an active principal and the college's time zone on praxis-demo |

On prod, 9 Dec 2026: the fill ran on praxis-demo (v0.1.1): 61 ingredients, 14 dishes, 8 professors, 36 students, 14 sessions, 147 records, 2 invites sent. Kishan removed the SSH inbound rule from the VM's security group the same day; the operator works through SSM only.

## 0B-u: staff security set-up on a phone (9 Dec 2026)

Kishan, on his phone as the demo professor: the forced set-up was hard. The authenticator app on the same phone could not scan the QR code on that phone's screen, and adding a passkey asked for NFC. He chose to keep the set-up required for staff (professors see students' records, some under 18) and make it easy.

- Authenticator app: an "Open in authenticator app" link hands the app the key (`otpauth://`, which Google Authenticator, Microsoft Authenticator and the iPhone's Passwords app open), and a "Copy key" button copies the key for typing in. The QR code stays for a computer.
- Passkey: on a phone (a touch screen as its main pointer) the passkey is asked of the phone's own screen lock (`authenticatorAttachment: platform`), so the phone does not fall back to the security-key sheet that asks for NFC. A laptop still may use a phone or a key.
- If a passkey still fails, the message says to open the page in Chrome or Safari, not inside an email app, and for staff points to the authenticator app below.

Tests: `e2e/auth.spec.ts` (a phone asks for the platform authenticator, a laptop does not), `e2e/navigation.spec.ts` (the link carries the same key as the one shown; Copy key copies it). Both failed before the change; `auth` and `navigation` pass in full on phone and laptop (50 passed, 2 skipped).

### Not checked

- A real phone. Which browser Kishan's link opened in is not known; a browser with no passkey support at all (some in-app or maker browsers) still cannot add one, and now says so. Kishan checks on his phone after the release.


### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | PASS | User verification stays required: the server's options are merged after the defaults and only the attachment comes from the request, limited to `platform` or `cross-platform`; verification takes its rule from the server. The 10-minute checks and the forced set-up are untouched. The key goes to the app on the device, never to our server or the page history; Copy key puts it on the clipboard, as Copy codes does with the backup codes. Noted, not a security risk: if a phone reloads the page while the person is in the authenticator app, set-up starts again with a new key |

After round 1, CI's Semgrep refused a regular expression built from the key in `e2e/navigation.spec.ts`. The test now reads the link with `URL`: the same check (an `otpauth://totp/` link whose secret is the key shown), and it passes on phone and laptop.

## 0B-v: alerts (9 Dec 2026)

Item 7 of Kishan's list, the monitoring part: free, on the same VM, alerts by email to Kishan through healthchecks.io, the external monitor the plan chose for alerts (SECURITY.md section 6).

- Backup heartbeat: `infra/backup.sh` pings the `praxis-prod-backup` check after every backup, and `/fail` when one fails; a night with no backup alerts after the check's grace time. The URL is read from a root-only file on the VM, never printed or committed.
- VM health every 15 minutes (`infra/health.sh`, `praxis-health.timer`): disk, memory, each environment's containers and `/readyz`, and in prod's logs a burst of errors, any broken audit chain (the nightly check's `AUDIT CHAIN BROKEN`) and a burst of refused sign-in steps, each counted over 16 minutes so runs leave no gap. A container or `/readyz` is looked at again after 90 seconds and counts only if still wrong, so a deploy or a reboot does not alert. It sends names and counts only, never a log line, so no personal data leaves the VM.
- Site down: UptimeRobot on prod's `/readyz` (Kishan's account).
- RUNBOOK: the monitors, the weekly EBS snapshot policy (Kishan sets it up), the SSH rule removed, prod released through the pipeline.

Tests: `scripts/health.test.ts` (Linux, in CI). Health: all well pings plainly; faults go to `/fail` with exactly the expected lines; a container that settles within the pause passes, one still wrong is named as it is then; a broken chain and 50 refused sign-ins alert; with no monitor set up nothing is sent. Heartbeat: a backup pings; a failed one pings `/fail` and still exits 1; an unreachable monitor never fails a good backup; no monitor, no ping. The settle, chain and heartbeat cases were also run by hand with the same stand-ins on the PC.

### Not checked

- On the VM: the timer is installed and the two URL files written after the merge, through SSM (section 4, item 21), once Kishan has saved the URLs. Then one manual run of each script shows a ping on healthchecks.io. `install-timers.sh prod` also enables prod's nightly backup timer, if it was not.
- The weekly EBS snapshot policy and UptimeRobot: Kishan sets them up (his steps, 9 Dec 2026). No Recycle Bin rule may keep EBS snapshots in the region, or deleted snapshots would outlive the 35 days.
- The thresholds (85% disk, 10% memory, 5 errors, 50 refused sign-ins) against the VM's real baseline: watched for the first week.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The nightly audit chain check logs a break as one error line, which the 5-errors threshold never reached: any `AUDIT CHAIN BROKEN` line now alerts on its own. 2. A deploy or a reboot passes through exited, missing and starting, and the timer fired at boot: a container or `/readyz` now counts only if still wrong after a 90-second pause, and the timer no longer catches up at boot. 3. Under `set -e` a failed ping ended a good backup with an error: a monitor that cannot be reached is ignored, and the backup's own exit code is kept on failure. 4. Docs: the promised sign-in failure alert is built (50 refused steps in 16 minutes), SECURITY's 80% made 85% as built, the finished SSH and heartbeat items struck, the snapshot policy marked as Kishan's step with the Recycle Bin caution, log windows overlap by a minute. Tests added for each |
| 2 | PASS | All four fixed. Noted and done: the log counts now run before the pause, so a paused run leaves no gap; the ASVS V16 row no longer says alerts are to come |

## 0B-w: bounced and complained emails (9 Dec 2026)

Item 7 of Kishan's list: SES tells the app when an email bounces or is marked as spam, so the principal sees a dead address (ADR-0011).

- The worker tags each prod message with its college and its email's id (`X-SES-MESSAGE-TAGS`); SES quotes the tags in its reports, which name no college of their own. Dev and the PC send to Mailpit, untagged.
- `POST /email-events` takes SES's reports from SNS on every host, with no college and no session (so it is outside the `Origin` check). It trusts a message only when SNS signed it, the certificate coming from an SNS address, on the exact topic in `SES_EVENTS_TOPIC_ARN`; without that setting it answers 404. It confirms the subscription only at an SNS address.
- A permanent bounce marks that email `bounced`, a complaint `complained`, with `bounced_at`, only if it was sent, inside the college the tags name. A soft bounce is left to SES's own retries. On the person, a hard bounce shows "Invite not delivered" and a complaint "Invite marked as spam"; the dashboard counts both among invites that did not get through.
- The report's recipient address is never stored or logged: the line names the college, the email's id and the status.

Tests: `apps/api/test/email-events.int.test.ts`: a hard bounce lands on the email the tags name, in the college they name, whatever the host; a complaint; a soft bounce changes nothing; a report signed by another key, from another topic, with a certificate elsewhere (never fetched), or not JSON is refused and changes nothing; the subscription is confirmed at an SNS address and not elsewhere; the older SHA-1 signature; a signed message that is not a report; 404 without a topic; every post without an `Origin`, as SNS sends it. `apps/worker/test/email.int.test.ts`: prod messages carry the two tags, local ones none. `apps/api/test/dashboard.int.test.ts`: an invite marked as spam counts. `apps/web/src/invite-state.test.ts`: the badge for failed, bounced and spam, and none otherwise. Each failed before its change.

### Not checked

- The AWS side: Kishan creates the topic, the subscription and the event destination (RUNBOOK section 4, item 14); Claude sets `SES_EVENTS_TOPIC_ARN` on prod and restarts the API. Then a mail to SES's bounce simulator (`bounce@simulator.amazonses.com`) shows the round trip.
- ~~Whether Cloudflare lets SNS's posts through to `/email-events` on prod~~ It does: the subscription confirmed on 10 Dec 2026.
- `.env.example` does not list `SES_EVENTS_TOPIC_ARN`: env files are not read or written by Claude (CLAUDE.md); the env schema and RUNBOOK item 14 document it.
- The topic's access policy stays SNS's default (the account may publish). Same-account principals with `sns:Publish` could publish to it whatever its policy says; to do harm they would also need a college's id and an email's id.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The certificate host check matched any `sns.*.amazonaws.com`, which S3 also serves for a bucket named `sns`: the host must now be SNS in the topic's own region, the path SNS's certificate path with no query, and a confirmation link a `ConfirmSubscription` on that host. 2. Every fetched certificate stayed cached, keyed with its query: now only a certificate that proved a signature is kept, four at most. 3. A complaint was recorded but shown nowhere: the people list says "Invite marked as spam" and the dashboard counts it among invites that did not get through. 4. No test proved the `Origin` exemption: every test now posts without an `Origin`, as SNS does (removing the exemption fails all 8, checked), and the 404 without a topic and the SHA-1 signature are tested. 5. ASVS V1.3.6 and V3.5.1 now describe the SNS addresses and the exemption. 6. A signed message that is not JSON answered 500 and could quote its text in the log: it now answers 200 and records nothing |
| 2 | FAIL | The six fixes hold. The spec (J1.13), RUNBOOK item 14, this section and the webhook's header still called a complaint "not delivered" or "did not arrive": all now say a bounce shows "Invite not delivered", a complaint "Invite marked as spam", and the dashboard counts both as not getting through; the test list above is complete |
| 3 | PASS | The wording matches the code in all four places; everything confirmed in rounds 1 and 2 holds. Left for the AWS setup: real SNS and SES messages, and Cloudflare letting SNS through on prod |

## 0B-x: My records (9 Dec 2026)

Item 7 of Kishan's list: a student's own list of every record (SPEC J4.9).

- `GET /api/records/mine` (`records.write`, so students only): the student's own records, newest first (date, then sheet number), with the sheet number, dish, date, subject, status, lateness, whether it was returned and not yet sent again, and the rating and marks only once the review is signed off and only as far as the college shows them (J7.3, J7.4), through the same `studentSees` the record screen uses; a professor's unfinished review stays theirs.
- The page `/records`: tabs for all, to finish (drafts, returned ones among them), waiting for review, reviewed; each row opens the record. Loading, error, offline (it opens from the last copy, like the record itself), empty and no-permission states through the shared list states.
- Navigation: students see Today, My records, Attendance, Inbox in a phone's bar; Journal, opened rarely, moves under More. Staff are unchanged.

Tests: `apps/api/test/marking.int.test.ts` ("J4.9 My records"): only the student's own records, newest first, no marks while the review is a draft, marks once signed off, a returned record flagged; hidden rating and marks, and marking off, leave the keys out of the answer; staff refused. `e2e/my-records.spec.ts` (phone and laptop, with the accessibility check): on a phone the bar shows Today, My records, Attendance and Inbox, Journal only under More; both records listed with their status, the tab narrows the list, a row opens its record. `/records` joins the screen sweeps: the accessibility sweep for every role on phone and laptop (22 passed with my-records) and the offline-states sweep (3 passed). The journal test now reaches Journal through More; journal, attendance, removal, navigation and records specs pass on phone and laptop (28).

### Not checked

- A long history: the list is not paged (about 400 records over four years is the most expected); paging when a college's numbers say so.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The list gave a signed-off review's rating and marks even when the college hides them or marking is off (J7.3, J7.4), the one student surface that did: it now uses `studentSees`, the record screen's own rule moved into one helper, and leaves the keys out. 2. No test covered that, nor the phone bar J4.9 names: both tested, and the tests cite J4.9. 3. `/records` was missing from the screen sweeps, so its states went unchecked for staff: added, and both sweeps pass |

| 2 | PASS | All three fixed: the keys are absent when hidden or off, the tests would fail without the check and cite J4.9, the phone bar is tested, `/records` is in both sweeps. Noted, outside this change: the worker's journal and bundle keep their own copies of the same settings check |

## 0B-y: the job queue's upkeep (10 Dec 2026)

Found by the new health check on its first run on prod: 16 errors in 16 minutes, all the worker's `Queue error: maintenance batch returned no result row`, about once a minute (60 in the hour looked at; counted by message only).

- Cause: pg-boss sends its upkeep as one query of several statements (`BEGIN; ...; COMMIT`) and reads the rows of every statement. pg answers such a query with one result per statement, and Kysely, which every query passes through (the tenant-aware pool, ADR-0002), read a single one, so pg-boss got no rows and every pass failed at its first walk. Finished jobs were never deleted on dev or prod since the queue went live, and the rest of each pass after that walk never ran. Expiry, earlier in the pass, still ran but read no count back, so it did one batch a pass. Sending and retries were not affected.
- Fix: the client each pool connection hands out joins the rows of every statement of such a query, with no command, so Kysely does not mistake them for a bare `COMMIT`. A single statement is answered exactly as before. One wrapper per pooled client, so Kysely keeps recognising a client the pool hands back. And a connection that such a query left inside a failed transaction (25P02 at the next checkout) is dropped and another taken, so the next caller does not fail with it. ADR-0014 notes both.
- After the release, the first upkeep pass deletes the old jobs in batches, and the health check's error count falls back to zero.

Tests: `packages/db/test/queue.int.test.ts`: pg-boss's upkeep (`supervise()`) through the app's pool raises no error (failed before with the error prod logs); `packages/db/test/pool.int.test.ts`: a query of several statements returns the rows of each, and a single statement as before (failed before with no rows); a query that fails inside its own transaction does not break the next one (failed before). The whole integration suite and the unit tests pass after the fix.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | PASS | Joined rows match pg-boss's own result handling; COMMIT and ROLLBACK, affected-row counts, cursors, cancellation, release and the tenant setting are unchanged; no other multi-statement SQL goes through the pool. Noted and done: a connection left in a failed transaction is now dropped at checkout (tested); ADR-0014 says the queue relies on the pool's rules; this section's account of expiry and of which test failed how is corrected |

| 2 | PASS | The checkout loop: the client is always set, the tries end, any other error is released and thrown as before, only healthy clients are wrapped; the new test failed before. Noted, outside this change: a query that leaves a healthy transaction open would still be handed on; none in the repo does |

## 0B-z: a real principal's invite, and the night's re-test (10 Dec 2026)

- `tenant:create --invite-principal`: a new college's first principal gets the invite email and chooses their own password (`invitePrincipal` in `apps/api/src/people.ts`), so no password is made, printed or kept by anyone else; until now the command printed a one-time password, which for a real person would pass through the operator's screen and the server's command history. The principal is the invite's requester (there is no one else yet); the audit names the operator. The address is checked as any person's is, lower-cased, before the college is made, and shows masked in the output. `principal:invite --host --email` is the way back: it adds the principal to a college that has none, or sends a new invite while they are still invited; it refuses someone with a password or an address that is not the principal's. On prod a printed one-time password is refused unless the college is a demo. `queueInvite` now needs only who asked and in which college.
- Kishan's decision (10 Dec 2026): no super-admin web console; the CLI stays (SPEC section 9 already listed the console as not to build).
- `docs/qa/real-phone-checklist.md`: every check the phase reports left for real phones, as one walk-through on the demo college, for Kishan's iPhone and Android check after v0.1.3.

Tests: `apps/api/test/people.int.test.ts` ("a new college's first principal, invited by email"): the person is invited, a principal, has no password, has one queued invite they requested and whose job names the college, and the audit names the platform three times; asked again while invited, a second invite and no second person; someone with a password, and a student's address, refused; a new address for a college that has a principal refused, and no one made; a bad address is refused and nothing is made. Each failed before. Local runs of the real commands: a synthetic college made with only the masked address printed; a bad address refused before any college is made; `principal:invite` sent the same college a new invite.

The night's re-test of main (25b1a38, all of 0B-u to 0B-y): type-check, lint, format, unit, integration all pass; the browser suite 144 passed and 5 failed late in a 29-minute run on the PC, each a 5-second wait for a screen still loading (accessibility on /settings and /privacy, attendance, audit, offline records). All five passed when run again (2, 5 and 1 passed), and the same commit passed every browser test in CI. The cause was measured later the same day (phase-0c.md, 0C-a): this PC at times takes seconds to start any new process, and PostgreSQL on Windows starts one for each new connection. Live dev: `/readyz` answers through Access and dev runs the image CI built from 25b1a38. The browser suite against live dev needs dev's test key, which only the VM holds: not run.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | Sound: tenant context, the job's college, a self-requested invite downstream, the audit, nothing secret printed, the welcome flow and MFA. 1. The address and the app database were checked only after the college was made, so a typo left a college with no principal and no command to add one: all checked first, and `principal:invite` adds one later. 2. No way to send a principal a new invite: `principal:invite` does. 3. Checklist steps that did not match the app (the 10-minute check before sign-off, setting up the attendance phone, a second scan, one phone per student, the data bundle needing a request first) are corrected, and the missing checks added (the location button, the WhatsApp status caption, notifications after a passkey sign-in). 4. The test now checks the job's college. 5. ASVS V6.3.2 describes the invite. Taken from the note for Kishan: on prod a printed password is refused unless the college is a demo |
| 2 | FAIL | The round-1 fixes hold. 1. `principal:invite` with a mistyped address could add a second principal to a college that has one, and invite a stranger's mailbox to every student's records: a new principal is now refused when the college has one (not erased), tested. 2. Checklist step 3.4 signed out, which turns notifications off by design: it now stays signed in, confirms with the passkey inside the app, and expects the next announcement |
| 3 | PASS | Both fixed: a principal of any status but erased blocks a new one, tested; step 3.4 follows the in-app passkey check. Noted and done: 3.4 first adds the professor a passkey if there is none |
