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
