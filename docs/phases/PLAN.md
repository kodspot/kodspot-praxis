# Phase plan

The order of work for KodSpot Praxis: foundation, one slice per journey, hardening, launch. Journeys and their acceptance criteria are in `docs/SPEC.md`. Last updated 3 Dec 2026.

**Status:** approved by Kishan on 3 Dec 2026 with two changes: all files in S3 Mumbai (ADR-0017), and Phase 0 split into 0A (on the PC) and 0B (in the cloud). Phase 0A is done (`docs/qa/phase-0a.md`). Phase 1 is done (`docs/qa/phase-1.md`). Phase 2 is done (`docs/qa/phase-2.md`). Phase 3 is done (`docs/qa/phase-3.md`). Phase 4 is done (`docs/qa/phase-4.md`). Phase 5 is done (`docs/qa/phase-5.md`). Phase 6 is done (`docs/qa/phase-6.md`). Phase 7 is done (`docs/qa/phase-7.md`); its printed-copy check waits for Kishan. Phase 8 is done (`docs/qa/phase-8.md`). Phase 9 is done (`docs/qa/phase-9.md`); its real-phone push check waits for Kishan's phone check. Phase 10 is done (`docs/qa/phase-10.md`). Phase 11 is done (`docs/qa/phase-11.md`). Phase 12 is done (`docs/qa/phase-12.md`). Phase 13 is done except the legal documents, which are with the college (`docs/qa/phase-13.md`). Phase 0B is built and running, prod included (`docs/qa/phase-0b.md`); open: the full browser suite against live dev, the invite email at Outlook, Yahoo and a college address (Kishan's came to the inbox), and one real bounce seen end to end. Phase 0C holds the work after the first release (`docs/qa/phase-0c.md`). Phase 15 (practicals by course, picking, recipes, costing) was approved by Kishan on 14 Dec 2026 after the clickable prototype; slices 15a to 15k are built, reviewed and on prod as v0.2.0 (released with Kishan's word, 14 Dec 2026; `docs/qa/phase-15.md`, with his open decisions). Phase 14 waits for the college's written word on the legal documents, its details, a pilot with one batch, and Kishan's word that a push arrives on a real phone.

## Rules for every phase

1. One feature branch per phase, small commits. Tests and docs change in the same commits as the code.
2. Schema changes follow `docs/DATA_MODEL.md` section 10.
3. Every new screen has the five states and uses `packages/ui` only.
4. At the end: `pnpm test:all`, exploratory browser QA written to `docs/qa/phase-<n>.md`, the reviewer subagent on the phase diff with every FAIL fixed.
5. Then a short phase report with evidence. Claude merges the pull request once CI is green and the reviewer passes, and goes on to the next phase. It stops for Kishan only for cloud accounts, paid services, prod and legal points (Kishan, 4 Dec 2026; CLAUDE.md).
6. Never push to `main`, deploy to prod, add a paid service, or read secrets.

## Order

| Phase | Builds | Journey | Needs from Kishan |
|---|---|---|---|
| 0A | Foundation on the PC | | Docker Desktop running; pick the visual direction |
| 0B | Foundation in the cloud | | About an hour for the AWS and Cloudflare setup; OK for one public IPv4; SES production access confirmed |
| 1 | People and permissions | J1 | Sample of the people CSV |
| 2 | Catalogue | J2 | Sample of the catalogue data |
| 3 | Lab sessions | J3 | |
| 4 | Record auto-fill and editing | J4 | Photo or scan of the paper sheet, including its printed heading |
| 5 | Writing, photos, submit, offline | J5 | Anthropic API key on the VM |
| 6 | Review and marking | J7 | Marks maximum and visibility defaults confirmed with the college |
| 7 | PDF journal | J8 | Pick among the PDF designs; the college's logo file |
| 8 | Attendance | J6 | |
| 9 | Announcements and push | J10 | A real iPhone and Android phone for one check |
| 10 | Social sharing | J9 | Pick among the share-card designs |
| 11 | Showcase | J11 | |
| 12 | Block and delete | J12 | The erasure hold: 365 days (Kishan, 10 Dec 2026) |
| 13 | Hardening | | The legal drafts: the college takes them from here (10 Dec 2026) |
| 14 | Launch | | DPA signed; college acceptance; go-live date |

The core lab loop (phases 1 to 7) comes first, so the college can start acceptance testing on dev while the rest is built.

Feature phases can start once Phase 0A is done. Until Phase 0B is done there is no dev environment, so "on dev" in an exit criterion is met on the local stack and run again on dev when it exists. Recommended: do Phase 0B straight after 0A.

The college logo is tenant data. A placeholder is used until the real file arrives, and it can be replaced at any time without a code change.

---

## Phase 0A: Foundation on the PC

**Goal.** A running skeleton on the dev PC that proves the risky code choices before any feature depends on them: tenancy, auth, the offline shell and rendering. It needs no cloud account.

**Deliverables.**

- *Repo and guardrails:* pnpm monorepo, strict TypeScript 7, Oxlint, Prettier, lefthook pre-push guard, env schema with fail-fast validation, CI (static, unit, integration, scans), local stack (PostgreSQL, S3 emulator, Mailpit), `pnpm test:all`, `/test-all`, `/fix-loop`, the healer guard script, Playwright Test Agents set up.
- *Data and identity:* `packages/db` with the first migrations (tenants, domains, branding, settings, users, roles, permissions, grants, consent ledger, audit log, status events, media), the tenant-aware pool, the RLS catalog test, seed factories, `pnpm admin tenant:create`. `packages/auth`: password with Argon2id and breach check, forced first password, MFA, passkeys, sessions, Turnstile. The route registry, `can()` and the generated authorisation matrix.
- *Platform:* health endpoints, security headers and CSP, structured logs, error tracking, the storage client, the email adapter, the Docker image.
- *UI system:* tokens, the component set, the app shell, the five states, and `/dev/ui` showing the three visual directions on four sample screens.
- *Measurements:* Typst (one 30-dish journal and one share card: time, memory and size, in a container sized like the VM), Harper's download size and speed on a throttled profile, the ASVS Level 2 checklist file.

*Moved out of 0A (4 Dec 2026, recorded in `docs/qa/phase-0a.md`):* Mailpit and the email adapter to Phase 1, with the first email; error tracking to Phase 0B, because it runs on the VM; the storage client and its local S3 stand-in to Phase 5, the first phase that stores files; the share-card measurement to Phase 7, with the designed templates on the same engine.

**Areas touched.** Everything. All new.

**Tests.** Migrations up and down. RLS catalog test. Tenant-pool isolation under concurrency. The same email in two tenants signs in to the right one. Every auth rule in `docs/SECURITY.md` section 2. Sign-in end to end for each role. Cross-tenant isolation across two local hosts, by screen and by API. axe and visual checks on `/dev/ui`.

**Browser QA script.** Sign in as each role at phone and laptop widths. Try a wrong password until locked. Enrol MFA. Add and use a passkey. List and revoke sessions. Open every component in every state at `/dev/ui`, light and dark. Load the shell with the network off. Open college B's host with college A's cookie.

**Risks.** Better Auth on the tenant-aware pool. Typst fit. Tool gaps around TypeScript 7. This phase is large; it is reported in four checkpoints matching the deliverable groups.

**Exit criteria.** `pnpm test:all` green on the local stack. Typst targets set from measurement, or ADR-0006 revisited. Visual direction picked. Reviewer PASS. `docs/qa/phase-0a.md` written.

---

## Phase 0B: Foundation in the cloud

**Goal.** The same image running on the VM behind Cloudflare, deployed by the pipeline, backed up and proved restorable.

**Deliverables.** Compose files for dev and prod. Error tracking (Bugsink on the VM). Cloud setup with Kishan (`docs/RUNBOOK.md` section 4). The dev deploy pipeline. Backups and a first restore drill. The Playwright harness against live dev. Email deliverability to seed inboxes. Harper on a real mid-range phone.

**Areas touched.** `infra/`, `.github/workflows/`, `e2e/` configuration, docs.

**Tests.** The full suite against live dev. Cross-tenant isolation across the two dev hosts. The restore drill's own checks.

**Browser QA script.** Open dev without the Access login. Sign in on a real phone. Open college B's host with college A's cookie. Check `/version` after a deploy.

**Risks.** Cloud setup depends on Kishan's time. Inbox placement for `kodspot.app` (first test: SPF, DKIM and DMARC pass, inbox). Memory on the 4 GB VM with both stacks.

**Exit criteria.** Dev reachable behind Access with isolation tests passing on it. A restore-drill report exists. Reviewer PASS. `docs/qa/phase-0b.md` written.

---

## Phase 1: People and permissions (J1)

**Goal.** The principal can populate the college and control who may do what.

**Deliverables.** People list, add and edit. Invite by email link, or a one-time password shown once. Bulk CSV import with a per-row report. Programmes, batches, terms and subjects. Batch membership for students and faculty. Per-person grants, starting with catalogue editing. The minor flag from date of birth. The privacy centre: notice at first sign-in, consent switches, and the principal's screen for recording a parent letter. Bounce webhook. The principal's dashboard shell.

**Areas touched.** `packages/db` (academic tables, `email_messages`), `people` and `academic` modules in API and web, email templates, the email job.

**Tests.** J1.1 to J1.9 end to end. CSV import integration tests, including a second run of the same file. Authorisation matrix for the new routes. Invite mail captured in Mailpit. Minor gating.

**Browser QA script.** Add a student with a bad email, then a duplicate URN. Import a CSV with good and bad rows. As a professor, open the people URL directly. Create a student aged 17 and check the locked features. Record a parent letter and check they unlock. Revoke a grant while the professor is signed in.

**Risks.** The college's CSV format is unknown until a sample arrives. Invite mail landing in spam.

**Exit criteria.** All J1 criteria tested and green on dev. Reviewer PASS. QA file written.

---

## Phase 2: Catalogue (J2)

**Goal.** The college's ingredients and dishes are in the system and editable by the right people.

**Deliverables.** Units with conversions, ingredients with aliases, dishes with default lines. Catalogue editor on phone and laptop. Search that finds an ingredient by any alias. Archive instead of delete. The CLI import with dry run. Audit entries.

**Areas touched.** `packages/db` (catalogue tables, `import_runs`), `catalogue` module, admin CLI.

**Tests.** J2.1 to J2.7. Import integration tests: validation, dry run, idempotence. Permission tests with and without the grant.

**Browser QA script.** Add a duplicate under a different alias and case. Edit a dish as a professor without the grant. Archive an ingredient that a dish uses. Run the import twice and compare counts.

**Risks.** The quality of the college's data: duplicates, mixed units, local names.

**Exit criteria.** J2 green. The college's sample imports cleanly on dev. Reviewer PASS.

---

## Phase 3: Lab sessions (J3)

**Goal.** A professor can plan a lab and students see today's lab.

**Deliverables.** Session planner: kind, batch, date, menu of 1 to 6 dishes, upload window, alternate-dish switch. Copy a session to another batch. Syllabus items per subject. Student home screen with today's lab. Professor and principal session lists.

**Areas touched.** `packages/db` (`activity_sessions`, `session_items`, `syllabus_items`), `records` module (sessions part), student home.

**Tests.** J3.1 to J3.5. Batch-scope tests for professors. Student home for a batch with and without a session today.

**Browser QA script.** Create a session with 7 dishes. Create one for a batch you do not teach. Copy last year's session. Open student home on a day with no lab.

**Risks.** Timetable edge cases: two sessions in a day, a session moved after students opened it.

**Exit criteria.** J3 green. Reviewer PASS.

---

## Phase 4: Record auto-fill and editing (J4)

**Goal.** A student opens a dish and gets a filled sheet they can adjust faster than writing on paper.

**Deliverables.** Record creation with header and lines copied from the catalogue. Pax scaler with manual-override marking. Line editing: quantity, unit, swap, add, remove, reorder. Ingredient requests and the professor's approval queue. Autosave with a visible save state. Screen kept awake in the editor. Online only in this phase.

**Areas touched.** `packages/db` (`work_records`, `record_ingredient_lines`, `ingredient_requests`), `records` module, the record editor.

**Tests.** J4.1 to J4.8. Unit tests for scaling and rounding. Cross-student isolation by screen and API. A 60-line record.

**Browser QA script.** Change pax several times after editing one line by hand. Request a missing ingredient and approve it as a professor. Try another student's record URL. Edit on a 360 px wide screen with one thumb.

**Risks.** Rounding rules for scaled quantities need the college's view. Editor performance with many lines on a mid-range phone.

**Exit criteria.** J4 green. The editor meets the interaction budget on a throttled profile. Reviewer PASS.

---

## Phase 5: Writing, photos, submit, offline (J5)

**Goal.** A student can finish and submit a record in a kitchen, with or without network.

**Deliverables.** The storage client (S3 Mumbai, ADR-0017) and a Docker-free S3 stand-in for the PC and CI. The outbox, the persisted read cache and the sync rules of ADR-0004. Photo capture, on-device compression, queued upload, server processing and the serving route. Harper grammar checking. "Improve my method" with the ledger, limits, cache and the unavailable state. Submit with sign-off and lock. Upload window with professor control. Sync chip and offline banner everywhere.

**Areas touched.** Web offline layer, `packages/db` (`sync_commands`, `record_revisions`, `ai_usage`, `ai_cache`), `media` pipeline in API and worker, `ai_writing` module, service worker.

**Tests.** J5.1 to J5.7. Unit tests for every conflict rule. Playwright with the network off: edit, photograph, submit, reconnect, no duplicates. Upload integration tests: wrong type, wrong size, EXIF removed. AI limit, budget stop and cache tests with the provider mocked.

**Browser QA script.** Go offline mid-edit, add photos, submit, come back online. Edit the same record in two browsers. Upload a renamed non-image. Hit the daily AI limit. Close the upload window and try a photo.

**Risks.** iOS storage eviction and the lack of Background Sync. Photo memory use on low-end phones. This is the largest feature phase.

**Exit criteria.** J5 green, including the offline suite in Chromium and WebKit. No personal data in any AI request, proved by a test. Reviewer PASS.

---

## Phase 6: Review and marking (J7)

**Goal.** A professor can assess a class faster than marking paper.

**Deliverables.** Review queue with filters. Review panel: rating, marks, feedback, sign-off. Return for correction. Visibility settings for ratings and marks, enforced in the API. Marking module toggle. Passkey re-check and reason for a change after sign-off. The in-app inbox, used here to tell the student. Keyboard flow on laptop.

**Areas touched.** `packages/db` (`assessments`, `assessment_components`, `notifications`), `marking` module, settings screen for the principal.

**Tests.** J7.1 to J7.8. API tests that hidden fields are absent, not just unseen. Audit entries with old and new values. Batch-scope tests.

**Browser QA script.** Review ten records in a row on a phone and on a laptop. Change marks after sign-off. Hide marks and inspect the student's network responses. Turn the module off mid-session.

**Risks.** The college's marking habits may differ from the assumed defaults.

**Exit criteria.** J7 green. Reviewer PASS.

---

## Phase 7: PDF journal (J8)

**Goal.** A student gets a professional journal PDF that the college accepts as the academic record.

**Deliverables.** The share-card measurement moved from Phase 0A (time, memory and size, sized like the VM). Three Typst journal templates with the college header, index, dish sections, photos, sign-offs and blank signature spaces. The export job and its history. The PDF builder with record selection, template choice and preview. Short-lived download links, 30-day expiry and regeneration.

**Areas touched.** `packages/render-templates`, worker render job, `packages/db` (`pdf_exports`, `pdf_export_items`), PDF builder screen.

**Tests.** J8.1 to J8.6. Text extraction asserting every paper-sheet field. Page PNG snapshots per template. Size, page-count and time limits from the Phase 0 measurement. Marks shown only when allowed.

**Browser QA script.** Export 30 dishes with photos. Export a record with no photos and one with ten. Print one copy and check margins and signature spaces. Try to export another student's record.

**Risks.** Template quality is judged by eye; expect design rounds. Very long method text and unusual photo shapes.

**Exit criteria.** J8 green. Kishan has seen a printed copy of each template. Reviewer PASS.

---

## Phase 8: Attendance (J6)

**Goal.** A class marks attendance in under a minute, and forwarding the code does not work.

**Deliverables.** Device binding and re-binding. Attendance windows with the rotating QR. The in-app scanner with the WebAssembly fallback. Live roster over server-sent events. Flags. Manual correction with reason. Options: fingerprint or face check, location check, selfie, each gated by consent.

**Areas touched.** `packages/db` (`user_devices`, `attendance_windows`, `attendance_entries`), `attendance` module, scanner and window screens.

**Tests.** J6.1 to J6.9. Unit tests for code generation and verification across step boundaries and clock skew. Tests for an expired code, another window's code, a second device, a device bound to another student, and a replay. Consent gating for selfie and location.

**Browser QA script.** Open a window on a laptop and scan from two phones. Photograph the code and scan the photo 15 seconds later. Sign in to a student's account on a second phone and scan. Close the window and scan. Correct an entry.

**Risks.** Camera permission behaviour in installed iOS apps. Scan speed with a whole class at once. The known video-relay limit.

**Exit criteria.** J6 green. A k6 run of 100 scans in 30 seconds passes. Reviewer PASS.

---

## Phase 9: Announcements and push (J10)

**Goal.** The principal reaches everyone, in the app and by push.

**Deliverables.** Announcement composer with audience. Fan-out to inboxes. Web push with VAPID. The install coach for iOS and Android. Permission prompt after a tap only. Read status for the principal. Pruning of dead subscriptions.

**Areas touched.** `packages/db` (`announcements`, `push_subscriptions`), `announcements` module, service worker push handler, worker push job.

**Tests.** J10.1 to J10.5. Audience tests: a person outside it cannot fetch the announcement. Push job integration tests with a mocked push service.

**Browser QA script.** Publish to one batch and check another batch's inbox. Subscribe, publish, receive on Android. On an iPhone: install, allow, receive. Block notifications and check the app still shows the inbox.

**Risks.** iOS push needs a real device and an installed app; it cannot be fully automated.

**Exit criteria.** J10 green. One real push received on each of Android and iOS, with screenshots. Reviewer PASS.

---

## Phase 10: Social sharing (J9)

**Goal.** A student proudly shares a dish, and the college's name only goes out on reviewed work.

**Deliverables.** Three share-card templates in two sizes. The share composer with preview. Platform rules as data. Native share with the clipboard caption, and the download fallback. Consent and review gates. Share log.

**Areas touched.** `packages/render-templates`, worker render job, `packages/shared` platform rules, `packages/db` (`share_events`), `sharing` module.

**Tests.** J9.1 to J9.5. Unit tests for caption and hashtag rules per platform. Consent gate for an adult and for a minor. PNG snapshots of each card.

**Browser QA script.** Share to Instagram and WhatsApp from Android and from an iPhone. Share from a desktop browser with no file sharing. Try as a minor without a letter. Try on an unreviewed record.

**Risks.** Share-sheet behaviour differs by phone and app. Platform limits change, which is why they are data.

**Exit criteria.** J9 green. One real share posted from each of Android and iOS in a private test account. Reviewer PASS.

---

## Phase 11: Showcase (J11)

**Goal.** Next year's students see the best of last year's work while they cook the same dish.

**Deliverables.** Picking from reviewed records. The showcase strip on the lab screen. Name shown only with consent. Automatic removal when consent is withdrawn or the record is erased.

**Areas touched.** `packages/db` (`showcase_picks`), `showcase` module, lab screen.

**Tests.** J11.1 to J11.5. Name hidden without consent. Students cannot reach the rest of a showcased record.

**Browser QA script.** Pick four dishes where three are allowed. Withdraw name consent and reload the lab screen. Open a showcased record's URL as another student.

**Risks.** Few. The feature depends on having a past batch, so tests use seeded history.

**Exit criteria.** J11 green. Reviewer PASS.

---

## Phase 12: Block and delete (J12)

**Goal.** The principal can remove access instantly and delete safely.

**Deliverables.** Block and unblock. Deletion with the 15-day grace period, notice to the person, and undo. The erasure job. The bulk-action gate. The `erasure_statutory_hold_days` setting, tested at both values.

**Areas touched.** `people` module, auth session revocation, the retention job, `packages/db` (user status and schedule columns).

**Tests.** J12.1 to J12.5. Sessions end at once on block. Grace, undo and erasure with time moved forward. After erasure no personal field of that person exists in any table, proved by a scan. Bulk gate.

**Browser QA script.** Block a signed-in student and watch their next tap. Delete, undo on day 14, delete again and pass day 15. Select six people and try to delete them.

**Risks.** The erasure hold is a setting, with both values built and tested: 365 days since Kishan's decision of 10 Dec 2026.

**Exit criteria.** J12 green. Reviewer PASS.

---

## Phase 13: Hardening

**Goal.** Every promise in the security, privacy and test documents is true and proved.

**Deliverables.** Password reset by email, and emails telling a person that a passkey was added or their password changed (moved from Phase 1). Rights requests: raise, track, export bundle, resolve. The full retention engine with its warnings. Audit view for the principal and the nightly chain check. ZAP, Semgrep, gitleaks and Trivy clean. The ASVS Level 2 checklist completed. Full-class load test. Accessibility pass on every screen and state. Performance budget met. Alerts complete and tested by causing each one. Legal drafts through lawyer review and published in the app. One incident walk-through.

**Areas touched.** Everything, lightly.

**Tests.** Retention with time moved forward. Rights-request flows. k6: 100 students submit within 60 seconds. axe on all states. Lighthouse budgets.

**Browser QA script.** Walk all twelve journeys for all roles on phone and laptop in one sitting. Raise each kind of rights request. Trigger each alert on dev.

**Risks.** Findings from scans and the lawyer may add work. Budget time for it.

**Exit criteria.** No high findings. Checklist complete. Load, accessibility and performance targets met. Reviewer PASS on the whole diff since Phase 0.

---

## Phase 14: Launch

**Goal.** The college goes live safely, and can be brought back if anything fails.

**Deliverables.** Prod environment configured. The college set up: branding, host, modules, settings. Catalogue and people imported. A restore drill run on prod's own backups. Monitoring and alerts verified on prod. Every runbook procedure performed once and corrected. College acceptance testing on dev with the principal and two professors. Checks on a real iPhone and a mid-range Android. The go-live checklist.

**Go-live checklist.** The college has settled the legal documents (data-processing agreement, privacy notice, terms, parent letter, grievance contact), as its principal told Kishan on 10 Dec 2026, and said so in writing. The data-processing agreement signed by both, the college and KodSpot. The confirmed notice and terms published in the app, with `NOTICE_VERSION` raised. Parent letters recorded for minors. MFA enrolled for all staff. Invite emails seen in the inbox, not in spam, at Gmail, Outlook, Yahoo and a college address, and one real bounce shown to the principal (ADR-0011). Backups green for 7 days and a restore proved. Incident contacts filled in and printed. Rollback rehearsed. A support contact agreed with the college.

**Areas touched.** `infra/`, configuration, docs.

**Tests.** Smoke test on prod. The full suite on dev against the release image. One real lab run as a pilot with one batch.

**Browser QA script.** The principal, one professor and three students each complete their main journey on prod with real accounts, observed.

**Risks.** First-day sign-in for a whole class. Go live in a quiet week, starting with one batch.

**Exit criteria.** Kishan and the principal both sign off. The pilot lab completes with no data loss and no S1 or S2 incident.

---

## Phase 15: Practicals by course, picking, recipes and costing

**Goal.** The practical as the college runs it: a professor plans a lab by course, students pick dishes (several per student, several students per dish), each student's sheet is costed from their own market rates, submission locks it, and the professor watches the lab live. Approved by Kishan on 14 Dec 2026 after the clickable prototype; work goes on without a stop at each slice.

**Slices (may be combined).** 15a iPhone field fix and the ingredient table with its editor. 15b Costing: college rates with history, the rate copied onto each sheet line, one costing function for screen, server, review and PDF. 15c Recipes: course, standard method, recipe status, recipe editor from the planner, change history; professors edit recipes by default. 15d Planner: labs, start and end time, publish now / at a time / draft, menu by course, dish panel, paste, copy, replace, rules for changing a published practical, the 6-dish limit raised. 15e Student menu board and picking with places, safe for the last place. 15f Professor live view, clickable dashboards, phone layout. 15g Attendance opening and closing by itself, lab screen, outside-activity QR. 15h Sharing additions, demo logo, demo photos, photo wall. 15i Editable Word record.

**Defaults to keep adjustable (not college policy).** A student writes only the dishes they joined; each team member costs the dish alone at the dish's pax and team totals are never summed; picking opens at publish and closes 30 minutes after the start; a missing rate warns, not blocks; the college's name on shares only after review; a lab clash asks "Book anyway"; a rate more than 50% from the college's is flagged. No percentage formula until the college gives one.

**Tests.** Unit tests for costing (g and kg, ml and l, pieces and dozens, packs, decimals, rounding, missing rates). Integration tests for isolation, the last place, double submit, locked edits, and recipe or rate changes that must not touch submitted sheets. Browser tests on phone and laptop in Chromium, and screenshots in WebKit at iPhone size.

**Exit criteria.** Every slice merged with CI green and reviewer PASS, evidence in `docs/qa/phase-15.md`, dev running the result. Prod only with Kishan's approval.

## Phase 16: Lab posters, practical activities, the demo refreshed, compact catalogue

**Status:** done, on prod as v0.3.0 (14 Dec 2026); evidence in `docs/qa/phase-16.md`.

**Goal (Kishan, 14 Dec 2026).** Before the second demonstration to the principal: attendance from a poster printed once per lab, with no screen in the lab (ADR-0027); practicals that are not cooking (table setup, napkin folding, service) and practicals that combine both, with each student's own record; the demo college refreshed so its three usable accounts tell one academic story; and the catalogue as compact as the student's ingredient table.

**Slices.** 16a The lab poster and poster attendance. 16b Activities in the catalogue and the planner (a catalogue item is a dish or an activity; an activity has a procedure and optional materials, no costing or cooking fields). 16c Activity sheets, review, the PDF journal and the Word file. 16d The compact catalogue (dish list, recipe lines, ingredients, activity materials). 16e The demo refresh command (demo colleges only, backup and dry run first, the three usable accounts kept). 16f Acceptance on dev (browser and the Android emulator).

**Exit criteria.** Every slice merged with CI green and reviewer PASS, evidence in `docs/qa/phase-16.md`, dev running the result. Prod, and the demo refresh on prod, only with Kishan's approval.

## Phase 17: Setting up made plain, and the fixes from Kishan's demo walk-through

**Status:** done, on prod as v0.4.0 (Kishan approved, 15 Dec 2026), PRs #83 to #87; evidence in `docs/qa/phase-17.md`.

**Goal (Kishan, 15 Dec 2026).** A principal or professor new to Praxis sets the college up without help, and the problems Kishan found on prod demo are fixed: plain error words, academic corrections, a courses editor, a setup guide, imports with blank cells, a request to change the attendance phone, URNs wherever a student is named, and a better person sheet.

**Decisions (Kishan, 15 Dec 2026).** A blank date of birth is accepted and the student is asked once at first sign-in. The parent-letter rule for a minor's optional features becomes a college setting, off by default (Kishan chose this after being told of the DPDP Act section 9 risk; ADR to follow). A blank URN is accepted with a warning. Courses are changed by the principal only, each change after a fresh passkey or code check. A student on a new phone asks to change it; the principal or a professor of the student's batch approves.

**Slices.** 17a Plain messages and academic corrections. 17b Courses editor. 17c Import with blanks, the date-of-birth question, the minors setting. 17d Phone-change request, release from People, URN everywhere, the person sheet. 17e The setup checklist, the archived view and small fixes.

**Exit criteria.** Every slice merged with CI green and reviewer PASS, evidence in `docs/qa/phase-17.md`, dev running the result. Prod only with Kishan's approval.

## Phase 18: The college's name, logo and app icon

**Status:** done, on prod as v0.5.0 (Kishan approved, 16 Dec 2026), PR #91; evidence in `docs/qa/phase-18.md`.

**Goal (Kishan, 16 Dec 2026).** Before the real college is made: the principal names the college and adds, replaces or removes its logo, and the installed app has proper icons on every phone (ADR-0030).

**Slices.** 18a Names, logo, icons and the Settings card with icon previews. 18b The Dashboard (renamed from Today for staff) and its latest dish photos.

**Exit criteria.** Merged with CI green and reviewer PASS, evidence in `docs/qa/phase-18.md`, dev running it. Prod only with Kishan's approval.

## Phase 21: Stores

**Status:** done, on prod as v0.8.0 (Kishan approved, 22 Dec 2026), PRs #103 to #107; evidence in `docs/qa/phase-21.md`. Slices 21e and 21f were built as one (21e).

Approved by Kishan on 21 Dec 2026, after planning the same day. A college's stores: what came in, what the practicals used, what is left, at what cost. The decisions:

- A new role, **Stores Manager** (the screen is **Stores**), which the principal can also give to a professor for one store. It sees the practicals (lab, time, batch, dishes) and never a student's name, sheet or the People screen. Professors read stock if the principal allows.
- All settings are the principal's: Stores on or off, the stores and who manages each (several stores, several managers; one "Main store" to start), which lab uses which store, whether students see default rates and whether those follow the latest purchase rate.
- Usage counts when a sheet is **submitted**, not when it is reviewed; a sheet returned and submitted again replaces its earlier usage.
- Students who cook a dish together are one **team**, counted once: the middle value of the team's submitted sheets. A student cooking alone counts by their own sheet. Sheets stay each student's own.
- Value by weighted average, in whole paise. Stock in one base unit per ingredient; a unit of another kind (pieces, spoons) needs a conversion the Stores Manager sets once per ingredient, with suggestions; students never see what was not counted.
- The register's entries are only added: received (a bill with many items and the price paid), used, wastage, stock count, transfer.
- A minimum per ingredient, and an estimate for coming practicals from the menu and recipes, always labelled as an estimate.
- Not built: purchase orders, supplier payments, GST, expiry dates.

Slices: 21a teams when picking a dish; 21b stores, the role, permissions and the principal's settings; 21c the register (receive, wastage, count, opening stock by Excel); 21d usage from submitted sheets and conversions; 21e estimates, low stock and the dashboard; 21f rates for students. After launch: transfers between stores and the principal's cost comparison.

Exit: each slice with tests, a review and evidence in `docs/qa/phase-21.md`; prod releases in the daytime with Kishan's approval.

## Phase 23: Functions

**Status:** built, 23a to 23e (24 Dec 2026), PRs #113 to #116; evidence in `docs/qa/phase-23.md`. Not on prod: that waits for Kishan's approval. Changed from the plan: a person's record of functions is a paper of its own and a section of My records, not a page inside the PDF journal, so the journal and its checked designs are untouched.

Approved by Kishan on 24 Dec 2026, after three rounds of planning the same day (ADR-0032). The college caters real functions (lunches, meetings, parties) as training, booked by a customer through a professor and run today on WhatsApp and a paper "Banquet Event Order / Function Prospectus". The decisions:

- A module of its own, off until the principal turns it on; its setup lives inside Functions, not in the college's Settings. Internal only: no customer sign-in, guest list or payment.
- A function is not a practical and belongs to no batch. Menu, team and arrangements are planned side by side; none waits for another.
- The principal permits. After that, a change to the date, timings, venue, price, nature or more guests goes back to the principal; menu and team changes only inform. The planner may ask again by hand; the principal may withdraw at any time, and a withdrawn function is plainly not permitted.
- A working plan and an official document are two things: "Issue" freezes a numbered version, prints come from an issued version, and the signed-copy tick names the version signed.
- A Chef is a role of its own for a chef who is not a professor; "chef" on a function is a duty a professor can hold too.
- Students from any batch are put on a function with a duty, told at once (provisional until it is permitted, then confirmed), and told of changes that concern them.
- No attendance. At closing the in-charge confirms each person (worked, or did not come); one button fills the rest. Confirmed work is the person's function log, in My records, on the person's sheet and in the journal. No sheet, report or marks unless the college asks.
- Reports: the prospectus PDF, a batch print for a period, the register, each person's contribution, a dashboard card.

Slices: 23a the module, permissions, the Chef role, the form, the principal's permission, the list, setup, copy. 23b the menu from the Catalogue with what it needs and costs, the team and duties, updates, notifications, the chef's and student's views. 23c issued versions, the prospectus PDF, batch print. 23d closing and the function log. 23e the register, the contribution report, the dashboard card, Excel. Later: stock issued to a function and its real cost, a scan of the signed copy, payments received, written reports or marks, guest feedback.

Exit: each slice with tests, a review and evidence in `docs/qa/phase-23.md`; prod releases in the daytime with Kishan's approval.

## Phase 24: a function's menu and the stores

**Status:** built (24 Dec 2026); evidence in `docs/qa/phase-24.md`. Not on prod: that waits for Kishan's approval.

From Kishan's check of v0.9.1 on prod (24 Dec 2026): the menu was typed by hand and the link to recipes, ingredients and the Stores was thin. What was found, and what was built:

- **Already there, hard to reach:** a typed line that named a Catalogue dish was linked to it, and its recipe was scaled to the guests for the kitchen, the planner (with cost) and the stores. Nobody could see or choose that link.
- **Partly there:** the stores saw what a function needs, as a sentence, with no stock beside it.
- **Missing:** choosing dishes by course, courses on the menu and the paper, a dish cooked for some of the guests, giving out stock for a function, and what a function really cost.

Built, reusing what exists: the practical planner's dish panel and the Catalogue's recipe sheet for the menu; the stock register's own entries, locks and weighted average for giving out and taking back; the existing notices for the stores. One migration (two columns on `function_items`, one column and two kinds on `stock_entries`). Practicals, sheets, attendance and the journal are untouched.

Decided here (Claude, for Kishan to overrule): giving out may take the stock below zero, as wastage and a practical's usage already can, and the sheet shows what the store has; a menu change never goes back to the principal (unchanged); the chef reads recipes and needs but does not edit the Catalogue unless they are also a professor (unchanged). Not built: reserving stock for a function, purchase orders, transfers between stores, a recipe of the function's own apart from the Catalogue's.

Exit: tests, a review and evidence in `docs/qa/phase-24.md`; a prod release in the daytime with Kishan's approval.

## Phase 25: functions made easy to write

**Status:** done and on prod as v0.12.0 (Kishan approved, 28 Dec 2026); evidence in `docs/qa/phase-25.md`.

From Kishan's walk-through of the form (28 Dec 2026): a professor plans 30 to 40 functions a month, and the form must be quicker than the paper. No migration and nothing new to set up: what helps is read from the functions the college already keeps.

Decided here (Claude, for Kishan to overrule): the date and time pickers are changed in the whole app, not in Functions only; suggestions come from the college's own functions with a short starting list, not from lists in Setup; a text one customer had is not offered for another; payment is only noted; the country code stays optional; VIPs stay a line in words, with no guest list; a line in words stays possible, as not everything served is a recipe.

Exit: tests, a review and evidence in `docs/qa/phase-25.md`; a prod release in the daytime with Kishan's approval.

## Phase 26: banquet orders, and three decisions

**Status:** done and on prod as v0.13.0, then v0.13.1 (Kishan approved, 28 Dec 2026); evidence in `docs/qa/phase-26.md`.

Kishan, 28 Dec 2026: Functions is called "Banquet orders"; the principal may reset a lost second step; records are erased after a second round of warnings even when no email can be delivered; `main` is protected on GitHub. No migration. The words change, not the code, the address or the tables (SPEC J13).

Exit: tests, a review and evidence; a prod release in the daytime with Kishan's approval.
