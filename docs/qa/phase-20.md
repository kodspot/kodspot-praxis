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
