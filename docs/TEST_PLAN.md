# Test plan

How KodSpot Praxis is tested with no human tester. One person owns this product, so every layer is automated and "done" needs evidence. Last updated 3 Dec 2026.

All the commands below exist (Phase 0A). Browser tests run on phone and laptop projects in Chromium, plus an offline project against the production build. Since 28 Dec 2026 (audit A36) two iPhone projects run in WebKit, in CI on every pull request: `iphone` (iPhone 15) runs the student journeys `e2e/attendance.spec.ts` (setting up the phone and marking present with the code; not the passkey test), `e2e/records.spec.ts`, `e2e/my-records.spec.ts` and `e2e/two-phones.spec.ts`; `iphone-offline` runs `e2e/offline-records.spec.ts` on the production build with its service worker. Their staff sign in with an authenticator code through the page (Chromium's virtual passkey does not exist in WebKit). Playwright's WebKit contexts are private sessions, which cannot keep a photo (a Blob) in IndexedDB, so adding a photo is tested in Chromium only. That leaves open in WebKit the third case audit A36 named, the photo prepared on the phone (shrunk and re-encoded with EXIF and GPS removed) and its upload, online or queued offline: a persistent WebKit context, which can keep the Blob, was tried on 28 Dec 2026 and on this Windows PC its first page load hung in most runs (it passed in some), so it was not added to CI. Until it runs in WebKit, a photo is checked by hand on a real iPhone before go-live (below). Every other spec stays Chromium only.

## 1. Layers

| Layer | Tool | Runs | Passes when |
|---|---|---|---|
| Static | tsc 7 (strict), Oxlint type-aware, Prettier | Stop hook, every PR | No errors |
| Unit | Vitest 5.1 | Every PR | All green |
| Integration | Vitest against a real local PostgreSQL 18 | Every PR | Migrations go up and down; the RLS catalog test passes; the tenant pool keeps tenants apart under concurrency |
| Authorisation matrix | Generated from the route registry | Every PR | Every guarded route refuses a signed-out caller and another college's session (401), and each role of the same college that lacks its permission (403; audit A83). Another college's or student's ids are asked for in each module's integration tests |
| End to end | Playwright 1.65 | After each dev deploy | Every journey passes for every role, on phone and desktop projects, in Chromium; the student journeys named above in WebKit (iPhone) too |
| Offline | Playwright with the network off | After each dev deploy | Drafts, photos and submit sync once on reconnect |
| Accessibility | @axe-core/playwright 4.14 | After each dev deploy | No violations on any screen state: `e2e/accessibility.spec.ts` visits every address for each role as it opens (phone and laptop), while it loads and when the server fails (phone; the same components on both layouts), and signed out; `e2e/offline-states.spec.ts` does every address offline on the build with the service worker |
| Visual | Playwright screenshots | After each dev deploy | No unexpected difference from the baseline |
| PDF | Text extraction and page PNG snapshots | Every PR that touches templates | Every sheet field is present; snapshots match; size and page limits hold |
| Load | Vitest over real HTTP (`pnpm load`), every CI run; k6 against dev and prod with Phase 0B | Every CI run; nightly on dev and before go-live with Phase 0B | 100 students submit within 60 s (`apps/api/test/submit.load.test.ts`), 100 scan in 30 s (`attendance.load.test.ts`); p95 under 800 ms; errors under 1% |
| Security | ZAP baseline and API scan, Semgrep, gitleaks, dependency audit, Trivy | PR (static scans), nightly (ZAP) | No high findings; no secrets; no critical vulnerabilities |
| Performance | Playwright on the production build, Lighthouse's mobile settings through DevTools (ADR-0022) | Every run, and after each dev deploy | First-load script 170 KB or less (gzip); sign-in page's largest paint under 2.5 s on slow 4G; editor answers under 200 ms |

## 2. Commands

| Command | Does |
|---|---|
| `pnpm typecheck`, `pnpm lint`, `pnpm format` | Static checks |
| `pnpm test` | Unit tests |
| `pnpm test:int` | Integration tests (needs `pnpm stack:up`; resets the test database, runs every migration up, down and up again) |
| `pnpm e2e` | Playwright against the local stack |
| `pnpm e2e:dev` | Playwright against live dev |
| `pnpm test:all` | Every layer, in order, with one summary |
| `/test-all` | Claude Code command: runs `pnpm test:all` and reports |
| `/fix-loop` | Claude Code command: the find-and-fix loop in section 6 |

`E2E_BASE_URL` points the same suite at the local stack or at dev.

## 3. Where tests run

Kishan's workflow is the default: merge, deploy to dev, test against live dev, promote the same image.

- **Dev is behind Cloudflare Access.** The suite signs in once with the Access service token, keeps the Access cookie in the browser context, and reuses it. Custom headers alone are not enough, because service-worker requests do not carry them.
- **Each run makes its own synthetic college** through a dev-only test API guarded by `TEST_API_SECRET`. The app refuses to start if that secret is set while `APP_ENV=prod`.
- **Cross-tenant tests use two real hosts,** `praxis-dev` and `praxis-dev-b`, so cookies and storage are separate exactly as for real colleges.
- **Locally,** tenants are `*.localhost` hosts, which browsers treat as secure, so service workers and passkeys work.
- **Visual baselines** are made only inside the Linux Playwright Docker image. Windows renders fonts differently.
- **Heavy suites** (k6, ZAP) run at night IST against dev, which is CPU-capped. One full-class load run happens against the prod stack with a synthetic college before go-live.

## 4. Test data

- Seed factories only, with fixed seeds, so runs repeat exactly.
- No real personal data anywhere: not in seeds, fixtures, logs or screenshots.
- Names come from a fixed synthetic list. Emails use the `example.com` domain.
- Passkeys use Chromium's virtual authenticator. Turnstile uses Cloudflare's dummy keys in local and dev.

## 5. Journeys to tests

Each acceptance criterion in `docs/SPEC.md` has at least one test that names it.

| Journey | Spec file | Also covered by |
|---|---|---|
| J1 People and permissions | `e2e/people.spec.ts` (invite email through Mailpit, import, professor refused), `e2e/reset.spec.ts` (J1.10: the reset link through Mailpit, once only, the change and passkey notices) | `apps/api/test/people.int.test.ts` (J1.1 to J1.9), `apps/api/test/auth.int.test.ts` (J1.10: hashed and sealed token, same answer for unknown addresses, inactive people, 3 an hour, own college only), `apps/worker/test/email.int.test.ts`, authorisation matrix |
| J2 Catalogue | `e2e/catalogue.spec.ts` (add, find by alias, duplicate refused, dish with a line; professor without the grant) | `apps/api/test/catalogue.int.test.ts` (J2.1 to J2.7, import dry run and second run) |
| J3 Lab sessions | `e2e/sessions.spec.ts` (professor pastes a 40-dish menu for the batch they teach, a 41st cannot be added, publishes it, copies it with its menu and saves a draft; that batch's student sees one lab today, another batch's none), `e2e/planner.spec.ts` (a dish made from the dish panel, its recipe opened from its badge, its pax, team and note kept, published at a later time), `e2e/picking.spec.ts` (J3.8: places by course, the last place, a full dish closed), `e2e/live.spec.ts` (J3.9: from today's card to the live view; a student put on a dish) | `apps/api/test/sessions.int.test.ts` (J3.1 to J3.9, menu rules, cancel and status history, syllabus, labs, drafts and publishing), `apps/web/src/menu-paste.test.ts` (J3.7) |
| J4 Record auto-fill and editing | `e2e/records.spec.ts` (filled sheet, pax after a hand edit, a requested ingredient approved, saved across a reload, another student refused), `e2e/performance.spec.ts` (60 lines within 200 ms on a four-times slower CPU, production build), `e2e/my-records.spec.ts` (J4.13: the Word file downloaded, a zip holding the sheets) | `apps/api/test/records.int.test.ts` (J4.1 to J4.7), `packages/shared/src/scaling.test.ts`, `packages/shared/src/word.test.ts` (J4.13: the zip's parts and CRCs, escaping) |
| J5 Writing, photos, submit, offline | `e2e/records.spec.ts` (grammar, AI unavailable, photo without GPS, submit), `e2e/offline-records.spec.ts` (offline edit, photo and submit on the production build, "saved on this phone" only once it is, then one sync), `apps/web/src/offline/sync.test.ts` (everything that waits is sent, on a full phone too) | `apps/api/test/photos.int.test.ts`, `sync.int.test.ts` (ADR-0004 rules), `writing.int.test.ts` (no personal data sent, limit, budget, cache), `records.int.test.ts` (submit, window), `packages/storage` unit tests |
| J6 Attendance | `e2e/attendance.spec.ts` (open, set up the phone, a 15-second-old code refused, marked present, the live roster, closed, a correction and its history), `e2e/attendance-poster.spec.ts` (J6.13: the principal prints a lab's poster from Academic, one page with the lab and its address; a student opens the address, sets up the phone and is marked present; the professor sees 1 of 1 with nothing opened), `e2e/attendance-camera.spec.ts` (Chromium only: the student's camera plays a picture of the code on the professor's screen, read by the bundled reader as on an iPhone, marked present with no "typed" note; a blank picture fails it), `e2e/lab-screen.spec.ts` (J6.10, J6.11: around the start it opens by itself on the lab screen; the count, no names; J6.12: the principal adds a lab and a screen, a device with no sign-in pairs with the code and shows the code by itself; switched off, it asks again) | `packages/shared/src/attendance.test.ts` (the code across step boundaries and skew); `apps/api/test/attendance.int.test.ts` (J6.1 to J6.9); `apps/api/test/attendance.load.test.ts` (`pnpm load`: 100 signed scans in 30 s over HTTP, p95 under 800 ms; run in CI) |
| J7 Review and marking | `e2e/reviews.spec.ts` (a return and ten reviews in a row, Ctrl + Enter on a laptop; the inbox; a change after sign-off; hidden marks absent from the student's network answer; marking off) | `apps/api/test/marking.int.test.ts` (J7.1 to J7.7, the fresh check before sign-off, settings) |
| J8 PDF journal | `e2e/journal.spec.ts` (choose records and a design, the worker makes it, download a real PDF) | `apps/api/test/journal.int.test.ts` (renders with real Typst; extracted text has every paper-sheet field, the review as allowed, sign-offs and signature spaces; own records only; expiry and making again; failure); `scripts/journal-samples.ts --budget` in CI on arm64 (J8.6) |
| J9 Social sharing | `e2e/sharing.spec.ts` (locked without consent, the composer's picture and a caption that fits Threads, saved and copied where files cannot be shared, the share sheet given the picture where they can, an unreviewed record refused) | `packages/shared/src/sharing.test.ts` (caption and hashtag rules for every platform); `apps/api/test/sharing.int.test.ts` (consent, a minor's parent letter, reviewed work only and the principal's setting, each size in each design, own records and photos only, the log without the caption); `apps/api/test/share-card.int.test.ts` (each design against its baseline picture) |
| J10 Announcements | `e2e/announcements.spec.ts` (publish to one batch, read in full in the inbox, another batch never sees it, read receipts, the inbox with notifications blocked, the prompt only on a tap, the iPhone install-first message, a phone changing hands) | `apps/api/test/announcements.int.test.ts` (audiences, inbox copies, the queued push, read receipts, no fetch outside the principal or across colleges, subscriptions: one person per browser, https only); `apps/worker/test/push.int.test.ts` (the payload decrypted as the browser would: title and link only, unreadable by another browser; a forgotten browser revoked; retries only for the unreached; none after reading in the app); `packages/db/src/push.test.ts` (keys) |
| J11 Showcase | `e2e/showcase.spec.ts` (four picked where three are allowed, a later batch's strip unnamed, named with consent and unnamed on withdrawal, the record's own address closed) | `apps/api/test/showcase.int.test.ts` (who may pick, reviewed only, the limit, audit; another batch sees photos and caption, the own batch does not; the name with consent only; the record and its media closed, a pick serves its own photos only; erasing the record removes the pick) |
| Retention at course end (PRIVACY.md section 7) | none: a nightly job | `apps/api/test/retention.int.test.ts` (with the clock moved: nothing at 31 days, the first warning at 29 days and once only, the second at a day before, erasure not before 48 hours after it; never without both warnings, however late; a later course end starts over; staff and students without a batch untouched; import runs and settled or unused ingredient requests gone after a year) |
| Audit log and chain check (SECURITY.md section 7) | `e2e/audit.spec.ts` (the principal opens it from Settings, filters, reads an entry, checks the chain) | `apps/api/test/audit.int.test.ts` (newest first, by action, person or record, a page at a time; refused to professors and students; never across colleges; an entry changed by the table's owner is found at its number, on demand and by the nightly job, and the other college's chain still holds) |
| Rights requests (PRIVACY.md section 6) | `e2e/rights.spec.ts` (a student asks to see their data, the principal handles and answers it, the student reads the answer; the principal raises one for a student; the principal makes the data bundle and the student downloads it) | `apps/api/test/bundle.int.test.ts` (the bundle holds the person's own data and files, no one else's, no sign-in secret; who may download, audited; the fresh check; one at a time, access only; 7 days; gone on erasure), `apps/api/test/rights.int.test.ts` (raise, follow, answer, the inbox entries without names, the status history and audit without the words, only the principal raises for someone or answers, each person sees their own, never across colleges, the warnings at 60 and 80 once each, kept a year after closing, kept after erasure) |
| J12 Block and delete | `e2e/removal.spec.ts` (a signed-in student blocked and signed out on their next tap, unblocked, deleted and undone, six at once with the typed phrase) | `apps/api/test/removal.int.test.ts` (sessions end and sign-in refused, the 15 days, the notice, undo, erasure with the clock moved past the grace at both hold values and a scan of every table for the person, the archive unreadable to the app, the bulk gate, audit; selfies past their date) |
| Themes (ADR-0024) | `e2e/appearance.spec.ts` (choose, reload, follow the device, axe in every look, a tap while a screen arrives), `e2e/offline.spec.ts` (the chosen look offline) | `scripts/themes.test.ts` (contrast of every theme, the lists of names match); `apps/api/src/design-preview.test.ts` |
| Isolation | `e2e/auth.spec.ts` (one college's session cookie does nothing at another's host), `e2e/records.spec.ts` (another student cannot open a record) | `apps/api/test/platform.int.test.ts` (the authorisation matrix: every guarded route refuses a signed-out caller, another college's session, and each same-college role without its permission); the integration tests of each module (another college's and another student's ids), `packages/db/test/tenancy.int.test.ts`, `catalog.int.test.ts` and `pool.int.test.ts` (row-level security); on live dev by hand, 10 Dec 2026 (`docs/qa/phase-0c.md`) |

## 6. The AI test loop

**Playwright Test Agents.** Set up with `npx playwright init-agents --loop=claude`. It writes the planner, generator and healer agents under `.claude/agents/`, plus `.mcp.json` and `specs/`. Re-run it after every Playwright upgrade. The planner needs `tests/seed.spec.ts`.

- The planner explores the running app and writes a plan in `specs/`.
- The generator turns one plan item into a test, checking selectors live.
- The healer repairs a failing test.

Playwright's test MCP server is used only by these three agents. Every test run uses the CLI.

**Healer rule.** The healer may change locators and waits only. It must never weaken or delete an assertion. A CI script fails any healer commit that removes or changes an `expect(` line, and the reviewer agent checks the same.

**Find-and-fix loop (`/fix-loop`).**

1. Run `pnpm test:all`.
2. Collect each failure with its trace, screenshot and log lines.
3. Decide for each: application bug or test bug.
4. Application bug: confirm a failing test names it, then fix the application.
5. Test bug: fix the locator or wait. If the assertion itself is wrong, stop and ask Kishan.
6. Re-run the affected tests, then everything.
7. Stop when green or after three rounds.
8. Write `docs/qa/fix-loop-<date>.md`: what failed, the diagnosis, what changed, what is still red.

Kishan reviews the diffs.

## 7. End of every phase

1. **Exploratory QA.** Open the running app in a browser and walk every journey built so far, per role, at phone and laptop widths: bad input, empty states, permissions, console and network errors. Write `docs/qa/phase-<n>.md` with screenshots, severity and steps to reproduce. Fix and re-run.
2. **Independent review.** Write the phase diff to a file and run the `reviewer` subagent on it. Fix every FAIL.
3. **Evidence.** The phase report quotes commands and their output and links screenshots. A claim without evidence does not count.

## 8. Working rules

- Tests are written with the feature, in the same commits.
- A bug fix starts with a failing test.
- A flaky test is fixed or deleted with a reason within one day. It is never retried into passing.
- CI minutes on GitHub Free are limited (2,000 a month, to confirm). PR checks stay under 8 minutes. The full end-to-end suite can also be run from Kishan's PC with `pnpm e2e:dev`.

## 9. Known limits

- iOS Safari is approximated by Playwright's WebKit. Push, Add to Home Screen, the camera, and a dish photo added and uploaded (online, and queued offline) need a manual check on a real iPhone before go-live (audit A36: the photo is not yet tested in WebKit).
- A real mid-range Android phone is needed once per phase for the performance and camera checks.
- Email deliverability is checked by hand with seed inboxes in Phase 0.
