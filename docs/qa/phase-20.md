# Phase 20: a release path that does not stop

Asked by Kishan on 21 Dec 2026, after four release stoppages in two weeks (the review of that day): fix the causes, not the symptoms, before the next feature. Prod itself never went down; what stopped was shipping.

## 20a: no Go program in the app image

**Cause, from the logs.** The image scan fails on any high finding with a fix. dbmate (Go) was in the image because the deploy ran `dbmate up`. Every new flaw in Go's standard library therefore stopped every release: 16 Dec 2026 (five CVEs; an exception by CVE number until 15 Jan 2027), and again on the nightly runs of 18, 19 and 20 Dec (CVE-2026-97050 in the same file, which the exception did not name; runs 50196424551, 50420790380, 50556523109). While `main` is red nothing deploys, an urgent fix included.

**Fix.** The servers apply migrations with `migrateUp` (`packages/db/src/migrate.ts`): same files, same `schema_migrations` table. dbmate is a development tool only and no longer a dependency of the API (ADR-0015, amendment of 21 Dec 2026). The exception is removed. The runner also takes an advisory lock and sets `lock_timeout` to 15 seconds.

**Evidence (PC, 21 Dec 2026).**

| Check | Result |
|---|---|
| `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | clean |
| Unit: `packages/db/src/migrate.test.ts` (the up part of every migration file; a file with no up part or the down part first is refused) | 3 passed |
| Integration, all 41 files, on a database built by the runner: up, all 43 down by dbmate, up again (`scripts/int-setup.ts`) | 491 passed |
| `packages/db/test/migrate.int.test.ts`: every file recorded once; a second run applies nothing | passed |
| `pnpm db:migrate` on the PC: `schema.sql` and `types.ts` unchanged | no diff |

**Not checked on the PC:** the image itself (Docker runs only in CI). CI's "Docker image" job on the pull request is the proof that the scan passes with no exception and that the image starts; CI's fresh `pnpm db:migrate` with its diff is the proof that a database built by the runner dumps to the committed `schema.sql`. The first deploy to dev is the proof on a server.

## 20b: tests that pass at any hour

**Cause 1, from the logs (run 49856612753, attempts 1 and 2).** The poster-attendance tests booked a practical as clock times on today's date, from "now minus 5 minutes" to "now plus 60". Near midnight those times ran into the wrong day, the server rightly found no practical, and CI failed at 22:42 and 00:02 India time. The server was right; one test even skipped itself at night without saying so.

**Fix.** `practical()` in `apps/api/test/attendance.int.test.ts` books through the API at daytime hours and then moves the practical to exact moments around now. No check was removed or loosened; the silent skip is gone. A test college's time zone can be set with `PRAXIS_TEST_ZONE`, and CI now runs the attendance tests a second time in a zone where it is 23:xx at that moment.

**Cause 2 (run 49911134958).** `photo-prepare.test.ts` does real compression; on a busy CI machine one test took 5.008 s against the default 5 s, and its unfinished queue then failed the next test. The file's tests now wait up to 30 s. No check changed.

**Evidence (PC, 21 Dec 2026, 20:38 to 20:40 UTC).**

| Run of `attendance.int.test.ts` | Before the fix | After |
|---|---|---|
| Zone `Etc/GMT-3` (23:38 there) | 8 failed, 34 passed: the errors CI showed (`no_practical`, 404 for 200) | 42 passed |
| Zone `Asia/Tehran` (00:08 there) | 2 failed, 40 passed | 42 passed |
| `Asia/Kolkata` | not run before | 42 passed |

`photo-prepare.test.ts`: 10 passed. The migration runner no longer lets a failed rollback hide a migration's own error (review of 20a).

**Not checked:** the first five minutes after midnight could not be reproduced by a zone at the time of the run; the fix does not depend on the hour, since it uses moments, not clock times. The other integration files that use today's date passed in all three night runs of 16 and 17 Dec and were not changed.

**Review of 20b, round 1: FAIL, fixed.** The first version of the fix booked the practical at 12:00 plus the minutes on today's date. The reviewer found that between 12:00 and about 14:10 college time the second of two practicals in one lab clashed with the first, already moved to "now", and was refused without the test noticing. Reproduced: in zone `Etc/GMT+8` (12:55 there) the two tests it named failed. Now the practical is booked on yesterday's date, which can never meet one placed around now, and a refused booking fails the test at once. CI's near-midnight step picks its zone ten minutes ahead, so the run cannot cross that zone's midnight.

**Evidence after the fix (PC, 20:58 to 21:07 UTC):** `attendance.int.test.ts` run once in each of the 24 hour-zones from `Etc/GMT+12` to `Etc/GMT-11`, so at every hour of the day: 42 of 42 passed in all 24, and in `Asia/Tehran` and `Asia/Kolkata`.

## 20c: a deploy that returns by itself, and a new flaw that does not stop a release

**Why.** Two findings of the review. (1) `infra/deploy.sh` stopped the old version before the new one was known to start; a version that failed to start left the environment down until someone acted. (2) Any newly published flaw failed every run, so nothing could be released (ADR-0031 has the reasoning; Kishan approved, 21 Dec 2026).

**What.**

- `infra/deploy.sh` notes the image that runs, waits at most three minutes for the new one to become healthy, and otherwise starts the old one again, keeps the new one's last log lines in a root-only file on the VM and fails.
- `.github/scripts/scans-block.sh` decides whether the vulnerability scans fail a run: the nightly run and pull requests that change what is shipped, yes; other pull requests and pushes to `main`, report only. Trivy's check of our own configuration files is a step of its own and always blocks.
- RUNBOOK: the deadline for a new flaw (2 days critical, 7 days high), no prod release in lab hours or late at night, and what a failed start does. The release note of v0.6.0 (`docs/qa/phase-18.md`, from the stale pull request #94) and the status in `CLAUDE.md`.

**Evidence (PC, 21 Dec 2026).** `scripts/scans-block.test.ts`: 11 passed, run once with the Windows skip lifted (CI runs it on Linux): nightly blocks, a push never, six kinds of pull request that change what is shipped block, three that do not only report, and a pull request with no base named gives no answer, which the workflow reads as "block". Type-check, lint and format clean.

**Proved on a server** by the drill on dev recorded below.

**Review of 20c, round 1: FAIL, fixed.** (1) The new version's last log lines were printed, and so would have reached the Actions log of a public repository with client addresses in them: they now stay in a root-only file on the VM. (2) SECURITY.md still said 14 days for a high finding: now 7, as ADR-0031 and the RUNBOOK say. (3) ADR-0031 cited a phone alert that does not exist: it now says so. (4) More files make the scans block: other lockfiles Trivy reads, `.dockerignore`, `.npmrc`. (5) The wording promised more than the code does: only an API that does not start is caught, since the worker has no health check. The decision step now fails visibly when its script fails, and a return that itself fails says so.

## Open items of Phase 20

- An alert on Kishan's phone when the nightly run fails, or prod is down (needs his accounts).
- A health check for the worker, so a worker that keeps restarting fails the deploy and alerts.
- Trivy still fails a run when it cannot download its own database (a registry limit).

## Drills on dev (21 Dec 2026, through SSM; prod looked at, not touched)

| Drill | Result |
|---|---|
| A version made to exit at start (`CMD ["false"]` on the running image), deployed with `deploy.sh dev` | `deploy.sh` failed with exit 1 after 12 s, said "did not become healthy" and "Returning dev to" the image before, then "dev is back on" it. Same image as before; API healthy; `/readyz` 200; `failed-start.log` mode `-rw-------`; Compose 5.8.1 accepts `--wait-timeout` |
| Rollback: the release before (commit 6166d09, `sha256:2844b27a76ea…`) deployed over the current one (`sha256:fe6768f274a6…`) | exit 0 in 11 s; "No new migration."; healthy; `/readyz` 200; `/version` names the older image |
| Forward again to the current release | exit 0 in 12 s; healthy; `/readyz` 200; `/version` names the current image |
| Prod's API container before and after each drill | same image, same start time |

Not drilled: a rollback across a release that changed the schema (none was at hand), and the prod route itself (`release.sh prod` with an older tag), which needs Kishan's approval in GitHub.

## 20d: the image is built once

**Why.** CI started and scanned an amd64 build; the Deploy workflow then built a second, arm64 image and deployed that one unchecked. The second build also repeated every download (npm, Typst, apt), so a registry problem could stop a deploy after CI had passed.

**What.** CI's "Docker image" job runs on an arm64 runner like the VM; on a push to `main`, after the image started and was scanned, it pushes it to GHCR under the commit's hash. It records the pushed digest in an artifact of the run; the Deploy workflow reads the digest from the artifact of the CI run that triggered it and deploys by it (ADR-0016, amendment).

**Review of 20d, round 1: FAIL, fixed.** The first version let Deploy pull the image by its commit tag and trust a label on it. Any workflow in the repository can push a tag and set a label, so a planted image could have been recorded as released and reached prod. The digest now travels in the CI run's own artifact. ARCHITECTURE.md and the open items were corrected too.

**Proof, the first run after the merge (commit b2521bc, 21 Dec 2026).** CI run 50699471215 on `main`: the image job pushed `sha256:b088f25ad7d8…` and uploaded the digest artifact. Deploy run 50701136176 read `image=…sha256:b088f25ad7d8…` from that artifact; the VM logged "No new migration.", "dev runs …sha256:b088f25ad7d8…" and "released b2521bc… to dev". The same digest at all three places.

## Releases

**v0.7.1 on prod (21 Dec 2026, 05:51 India time, Kishan approved in GitHub; Deploy run 50689471218).** That hour is before any class but it is night work, the kind the rule written the same day (RUNBOOK section 6) asks to avoid: the release had been started before the rule was merged and was approved when Kishan was at the PC. From now on a prod release waits for the day. Tag on commit 6166d09 (20a and 20b). Before it, dev was checked as a user on that image: `/healthz`, `/readyz` 200, `/version` the deployed digest; a student, a professor and a principal signed in (staff with their passkeys) and opened their main screens with no server error and no console error; nothing was written. On prod the migration step logged "No new migration." on a database dbmate had migrated; prod runs `sha256:2844b27a76ea…`, the image dev ran for that commit; `/readyz` 200 and that digest at `/version` on praxis-demo and praxis-kle.

**Not on prod yet:** 20c and 20d change no application code, but prod's deploy takes its scripts from the released commit, so the return-by-itself of `deploy.sh` reaches prod with the next release.
