# Phase 16 QA: lab posters, practical activities, the demo refreshed, compact catalogue

## 16a: A lab's printed attendance poster (ADR-0027)

**What changed (Kishan, 14 Dec 2026).**
- Academic › Labs: each lab has **Print poster** (an A4 PDF: the college, the lab, a large QR code, three steps, the address for a camera that fails) and **Replace poster** (a new code; the printed one stops working; asks for a fresh passkey or code). Every download is the same poster.
- A student scans the poster with the app's Scan, or opens its address with the phone's camera (`/scan/<code>`): signed in, phone set up, they are marked for their own practical in that lab now. From 15 minutes before the start; present until 15 minutes after it, late after that until the end. Refused with the reason otherwise. After marking, a button goes to today's practical.
- The server finds the practical (`POST /api/attendance/scan` accepts the poster's code); the entry has `method = 'poster'` and no window. The college's fingerprint-or-face, location and selfie options apply as for any scan. The rotating code and paired lab screens stay, optional.
- Migration `20261216090000_lab_posters` (`labs.poster_code`, `attendance_entries.method` gains `poster`). Docs: ADR-0027, SPEC J6.13, DATA_MODEL, SECURITY ("Lab poster"), TEST_PLAN, PLAN (Phase 16).

**Tests run.**
- Unit: the poster code read from its address or alone, and never from a rotating code, six digits or another address (shared, 7).
- Integration, attendance 42 (9 new, 3 from the review): printed by the principal only, a PDF, the same code every time; present once, by poster, with no window, on the professor's roster; late after 15 minutes and too early with the time it opens; another class, a lab with nothing now, closed by the professor's hand, a cancelled practical; two practicals back to back; a replaced poster refused and an archived lab's poster not printed.
- Browser, local: `attendance-poster.spec.ts` (the principal prints from Academic; one page with the lab and its address; the student opens the address, sets up the phone, is marked present, goes to today; the professor sees 1 of 1).
- The poster looked at, with a long and a short lab name (one page each), and its QR code read back by a decoder (OpenCV) from the PDF at print resolution.

**Review round 1 (FAIL, 6 findings, all fixed).**
1. A professor who closed attendance early and opened it again still had poster scans refused: now only the latest window decides.
2. A signed poster scan never expired (the code does not change), so it could be kept and replayed: the phone now signs a moment the server gives that student, good for 2 minutes.
3. The poster page sent the scan before a selfie the college asks for: it now waits for it.
4. A late scan told the student "marked present": it now says late.
5. A busy server answered 500 for a poster: now 503, try again.
6. Missing tests: another college's student, a draft practical, a late scan's history, closed then reopened, and the replays.
The browser accessibility check also found the poster buttons' spoken names did not contain their visible words; fixed ("Print poster of …").

**For Kishan to check.** Print a poster on the college's printer and scan it with an Android phone's camera, an iPhone's camera, and the app's Scan.

## 16b and 16c: Activities beside dishes (ADR-0028)

**What changed (Kishan, 14 Dec 2026).**
- Catalogue: **Add an activity** beside Add a dish. An activity has covers, a standard procedure and optional materials; no cooking time, temperature, portion or costing. Ingredients gain a kind: **Material** (plates, chairs, napkins) for activities, Ingredient for dishes; each editor offers only its own. A dish stays a dish and an activity an activity.
- A default course **Service and presentation** (synced to every college) groups activities on a menu. The planner shows "Activity" against them; a menu may hold dishes and activities together.
- A student's sheet for an activity: covers, materials used (optional), procedure followed, observations, photos; never costed; submitted once the procedure is written. Read views, the PDF journal and the Word file name and lay it out so, with no ingredients or costing table. Food records are unchanged.
- Migration `20261216100000_activities` (`dishes.kind`, `ingredients.kind`, `work_records.kind` gains `activity`). Docs: ADR-0028, SPEC J2.10 and J4.14, DATA_MODEL.

**Tests run.**
- Integration: catalogue (an activity with materials, never cooked, complete with only its procedure; a dish refuses materials and an activity ingredients; a kind is kept), records (an activity picked beside a dish on one practical, its own sheet of kind activity, the procedure named when missing, submitted with no materials, listed as an activity).
- The journal rendered with an activity record and looked at: covers, materials, procedure followed, observations, photos, feedback, no costing.

**Review round 1 (FAIL, 5 findings, all fixed).**
1. The Excel import and export lost the kind: both sheets now have an optional **Kind** column (ingredient or material; dish or activity), exported and imported; a row that would change an existing item's kind is a problem row.
2. A wrong kind was permanent: an ingredient's kind can now be changed while no dish or activity uses it (refused after), and approving a student's request asks the kind.
3. An activity's sheet still showed mise en place, called its lines ingredients and said "the dish is written for": now materials, no mise en place, covers.
4. A college rate on a material could silently block saving an activity's line (a hidden rate check): no rate is read, checked or sent for an activity.
5. The printed parts had no test: the PDF journal (integration) and the Word sheet (unit) now check an activity's layout, and the tests name J2.10 and J4.14.
Also: DATA_MODEL ("Other lab courses", key columns), the dashboard's "done most" label, and the data-export bundle now carries each record's kind.

**Tests run (after round 1).** Unit: the Word sheet, 2 new. Integration: catalogue 22 (Excel with Kind, a kind put right while unused and kept once used), journal 13 (an activity printed with covers, materials, procedure, observations, no costing), records (the activity sheet). Browser: activities, catalogue, records, costing, planner, my-records, journal, picking, recipes (28 passed before round 1).

## 16d: The compact catalogue

**What changed (Kishan, 14 Dec 2026: "compact and consistent catalogue and information presentation").**
- A dish's or activity's lines in the catalogue are one compact row each: number, name, mise en place under it, quantity and unit on the right. Editing, a row opens its fields in place (Done closes it); a new line opens by itself, and a line with a problem opens to show it. One line open at a time, no stacked pop-ups.
- Read only (a student, or anyone without the right to edit): the recipe at a glance, a short summary of its details (course, code, pax or covers, times, portion) and its lines as a numbered list, with the method as text, instead of a form of greyed-out fields.
- The dish and ingredient lists were already one compact row per item and are unchanged.

**Tests run.** Browser, local: catalogue, recipes, planner and the accessibility sweep, phone and laptop. Screens looked at on a phone: a ten-line recipe while editing (one line open) and read only as a student.

**Review round 1 (FAIL, 3 findings, all fixed).** A line refused by the server was held open and could not be closed, and after removing a line its message could move to the next one: now a refused save opens the first refused line, the others show "Needs a fix", Done always closes, and removing a line clears the messages. Closing or removing a line lost the keyboard's place: it now goes back to the row (or to Add when none is left). The behaviour had no test: `catalogue.spec.ts` now opens rows one at a time, changes and closes one (focus back on its row), has a refused line open itself, and checks the student's read-only recipe (no form fields), with the accessibility check on an open line and on the read-only view.

## 16e: Refreshing a demo college

**What changed (Kishan, 14 Dec 2026: a fresh, consistent demo; backup and dry run first; his three accounts kept).**
- `demo:reset --host … [--confirm]` (`apps/api/src/demo-refresh.ts`): a dry run unless `--confirm`, listing what would go. Only a college whose slug ends in `demo`. Removes everything academic and the catalogue, the photos (their files after the commit), and the fictional people's sign-ins, devices and links. The fictional people (`<name>@<slug>.example.com`) become tombstones ("Erased person", `erased-<id>@erased.invalid`, status `erased`), as after an erasure, because `status_events` is append-only and points at them. Kept: every real account with its passkeys, the college's settings and branding, the audit log (it gains `demo.reset`).
- `demo:fill` replaced by one academy (`apps/api/src/demo-academy.ts`): 11 dishes and 6 service activities with recipes, materials and rates; programme BHM, batch "BHM 2025–29", subjects BHM301 and BHM302; three labs; two fictional professors, 25 fictional students; a food practical 10 days ago and a service practical 3 days ago (attendance with absences and late corrections, records, costing, reviews, photos), and a combined practical in 7 days left as a draft. The Demo Professor and Demo Student accounts are kept as they are (or invited when missing) and join the batch. `demo:photos` is gone: photos come with the fill (`apps/api/demo-photos/CREDITS.md`, 10 CC0 photos, each on the item it shows).
- The dashboard's weekly submissions and review times count only records that still exist, so removed records (a demo reset, an erasure) no longer count.

**Tests run.** Integration `demo-fill.int.test.ts` (5 after round 1): refuses a college that is not a demo; the fill (26 students, 11 dishes, 6 activities, 3 practicals, more than 40 records and 10 photos, the Demo Student's dal tadka and formal table setup reviewed, the combined practical a draft, costing, credits, the dashboard); the reset (a dry run changes nothing; then only tombstones and the kept accounts are left, the audit log grows, a refill invites no one). `dashboard.int.test.ts`: the fixed-clock week test now gives each event its record. Full: unit 199, integration 445, lint and typecheck clean.

**Review round 1 (FAIL, 4 findings, all fixed).**
1. `--confirm` with no file storage would have deleted the rows and lost the file keys: the reset now refuses before changing anything, the admin tool no longer falls back to disk storage when APP_ENV is unset, and a file that fails to be removed is listed for removal by hand.
2. Late attendance was written as a scan after the window: now a scan inside the window (present, by the student), then the professor's correction to late with its reason, a second status event and an `attendance.corrected` audit entry, as the app writes it.
3. Checks lost with the old tests are back (sign-off names, attendance history, every assessment signed off, sessions inside their term, dates of birth only under 18, photo owner and thumbnail, invites by the operator's tool, a bad address refused, a second fill refused), and new ones: the dry run leaves users, the audit log and files alone; a kept account's passkey and session survive; another college's `example.com` person is untouched; removed records no longer count on the dashboard.
4. The tombstone now matches an erasure: two-factor, deletion and retention fields cleared, verifications, sign-in counters and consent entries removed, a `user → erased` status event.
Also: the demo has no minors (a second-year batch), and the RUNBOOK names the full backup (`backup.sh <env> full`).

**Not checked yet.** The refresh on prod waits for v0.3.0 (Kishan's approval), then: backup, dry run, `--confirm`, fill.

## 16f: Acceptance on dev, and its fixes

**Acceptance (14 Dec 2026).** A tester drove real browsers on live dev (fictional College A, everything made prefixed "16f"): the principal on a laptop, the professor, the student on a laptop and at a 412×915 phone size, and the student on the low-memory Android emulator (oldphone2gb, Chrome 113). Screenshots: the session's scratchpad, `acceptance16/`.

- Poster: printed from Academic → Labs, one A4 page; its QR decodes to the dev `/scan/<code>` address and matches the printed one. Replacing it asks first; the old code is then refused with "This poster is no longer in use". PASS.
- Catalogue: two materials and an activity added; no cooking fields; compact rows open one at a time, by mouse and keyboard, and Done returns the focus to the row; a refused line opens itself and the other says "Needs a fix". PASS, with bugs 1 to 3 below.
- Student: marked present from the poster's address on a laptop, "already marked" on the phone size; the activity sheet has covers, materials, the standard procedure, the procedure followed and observations, no costing or mise en place; submitted. PASS, with bug 4.
- Professor: the roster shows the student present; the record reviewed and signed off; the journal (three designs) and the Word file lay the activity out with materials and procedure and no costing. PASS.
- Android emulator: refused at first as not the student's attendance phone (the laptop was); released by the professor from the roster with a reason; then set up and marked present from a second lab's poster, and the activity sheet opened. PASS.

**Bugs found, fixed.**
1. Escape in the dish or activity editor lost changes without asking: it now asks "Your changes are not saved. Leave them?".
2. A recipe line's empty quantity showed the validator's text ("Too small: expected number to be >=0.001"): now "Give a quantity above zero."
3. After a refused save the keyboard was left on the page: it now goes to the first field that needs a fix, scrolled into view.
4. An activity sheet's material rows were read aloud as "Ingredient 1", and its editor was titled "Ingredient": now "Material".

**Beginner problems, fixed.**
- The poster scan page showed the rotating-code card too (its camera, its six digits, a second "Mark me present"): a poster's page now shows only the poster card, with the result in it.
- Setting up attendance on a computer now warns that the phone brought to the lab should be the one set up.
- Today's cards name the lab beside the batch, so two practicals a day differ.
- A practical with activities says "Pick what you will do…" (and, once picking has closed, "What you took is below"), not "Pick your dishes… cook".
- An activity's catalogue badge says "Procedure ready" or "Procedure missing", and its history counts materials.
- The read view names its table ("Materials used" or "Ingredients"); the showcase card counts "from this batch", not "for this dish".

**Review round 1 (FAIL, 4 findings, all fixed).**
1. With the code card hidden on a poster's page, a refused poster left only the same button: after a refusal, "Scan your professor's code instead" brings back the camera and the six digits (browser test: a poster no longer in use, then the code form).
2. "Keep editing" lost the keyboard's place: it goes back to where it was (browser test: the row is focused again).
3. The focus on the field needing a fix could be lost to a re-render: the flag is cleared only when the focus is given.
4. Two "dish" wordings left: the showcase count and the closed-picking line, now neutral or activity-aware.

**Review round 2 (FAIL, 1 finding, fixed).** A second Escape while the "not saved" question was open lost the keyboard's place: it now means "Keep editing" (browser test: Escape twice, the row focused). Round 3: PASS.

**Left as they are (noted for Kishan).**
- The professor's attendance page still opens a rotating code 15 minutes before the start, even in a lab with a poster: the poster works beside it; the professor can ignore the screen.
- The printed fallback address is 22 mixed characters: meant for a phone's camera; typing it is the last resort.
- The poster origin of a mark is stored (`method: poster`) but not shown in the roster.
- An activity's Today picture is the generic plate drawing.
- Dev College A prints the college name its branding has.

**Tests run.** Integration catalogue (a line's quantity refused in plain words: the bug's test first, failing). Browser: the compact-rows test now also checks the discard question on Escape, the plain message and the focus on the field (failed before the fix, passes on laptop and phone); catalogue, poster, activities, attendance, showcase, picking and records: 26 passed. Unit 199, integration 445, lint and typecheck clean.

## Release and the demo refresh (14 Dec 2026)

- v0.3.0 tagged on 2ab575e, the commit dev ran, and released to prod with Kishan's approval of the production deployment (backup, migrations, the same image as dev). Checked from outside: `/healthz`, `/readyz` and `/version` (`sha256:66c6c914…`) on `praxis-kle` and `praxis-demo`.
- Demo refresh on `praxis-demo`, in the api container through SSM, as Kishan authorised (only the demo college, his accounts kept, backup and dry run first):
  1. A full backup: `20261214-133109F` (13:31 UTC).
  2. The dry run listed only demo data: 44 fictional people, the old academy (148 records, 15 sessions, 14 dishes, 61 ingredients) and 82 files.
  3. `--confirm` removed exactly that; every file was removed (none listed for removal by hand).
  4. `demo:fill`: 26 students, 11 dishes, 6 activities, 3 practicals, 46 records, 37 photos; no invite sent (the Demo Professor and Demo Student accounts were there and kept).
- Read-only check afterwards: 31 active people (4 real accounts, 2 fictional professors, 25 fictional students), 44 tombstones; the kept accounts' passkeys there; practicals on 4 Dec and 11 Dec held and 21 Dec a draft; three labs; records food and activity, mostly reviewed; no other college's people changed.

**Still Kishan's.** Print a lab poster and scan it with real Android and iPhone cameras; fingerprint or face at a scan on a real phone.
