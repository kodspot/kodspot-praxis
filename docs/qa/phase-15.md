# Phase 15: Practicals by course, picking, recipes and costing

Approved by Kishan on 14 Dec 2026 (`docs/phases/PLAN.md`, Phase 15). Evidence per slice, newest last.

## 15a: iPhone fields and the ingredient table

**What changed.**
- The iPhone overlap Kishan sent on 11 Dec: a field inside a grid could not shrink below its content (grid items default to `min-width: auto`), and iOS Safari gives date and time inputs a width of their own. Every field in `packages/ui` may now shrink, date and time inputs fill their box, and on a phone the sheet's date and pax stepper each take a whole row.
- The ingredient cards became a table (SPEC J4.10): one row per ingredient with its number, name, mise en place and quantity. A tap opens an editor (a bottom sheet on a phone, a dialog on a laptop); nothing changes until Save, closing with changes asks first, and remove asks too. Each row says Saved, Not saved yet, Saving, On this phone, or Not saved with the reason. A known ingredient fills its unit. "Use suggested" puts back the recipe's quantity, which then follows the pax; a line changed by hand shows "Changed by you · suggested …".
- Saving is unchanged underneath (ADR-0004): the editor hands the finished line to the record's own save, which sends within 2 s.
- The editor checks a quantity's range and unit before Save, so a line the table would hold back can no longer be made from the screen.

**Tests run.**
- `pnpm typecheck`, `pnpm lint`: clean.
- Unit: `record-lines.test.ts`, 8 passed (row state added).
- Browser, local stack, Chromium: `records.spec.ts` (phone and laptop), `two-phones.spec.ts`, `offline-records.spec.ts`, `performance.spec.ts` (the editor answers within 200 ms with 60 lines on a 4x slowed phone): all passed. Every assertion kept; the specs now reach the lines through the table (`e2e/ingredient-table.ts`). The offline spec now proves the editor refuses a quantity without a unit, where it used to make the table hold one back.
- An axe check with the editor open found that a row's label hid its visible text (WCAG 2.5.3); fixed by naming each row by its own text.
- Looked at, not only tested: screenshots in Chromium at 1280 px and in WebKit as an iPhone 13. Two faults were found and fixed: the "changed by you" note squeezed the name on a phone (it now sits on the row's bottom line), and WebKit painted rows blank after a scroll because of `content-visibility` (removed; the 60-line speed test still passes).

**Not checked.** A real iPhone and Android (WebKit on Windows is close to Safari, not the same).

**Review round 1 (FAIL, 7 findings), all fixed.**
1. "Use suggested" never made a line follow the pax again: the server kept "changed by hand" for ever, and the suggestion showed in the line's current unit. Now the line carries an explicit `followPax` intent (sent once), the server clears the mark and puts back the recipe's unit, and lines keep that unit (`base_unit_id`, migration `20261214090000_line_base_unit`, backfilled without losing data). Integration test written first and seen failing without the fix; an e2e step takes the suggestion back and checks the line then follows the pax.
2. An editor left open while a save answer arrived could write old values over another phone's change: the editor now keeps the line as it opened it and hands back only the fields the student changed.
3. Leaving the record with changes in an open editor lost them silently: the leave guard and the browser's close warning now count them.
4. A moved or rescaled row could say "Saved" while only on this phone: such rows are marked until the server answers; a refused line fixed in the editor no longer keeps its old refusal.
5. The Move buttons' names did not contain their visible text (WCAG 2.5.3): named by what they show.
6. Remove and discard confirmations were silent to screen readers: focus goes to the safe answer, which reads the question.
7. The editor neither limited nor explained a too-long name or mise en place: limits of 120 and 200 characters, and the server's refusal shows against the field.

**Tests run after round 1.** Unit 172 passed; integration 380 passed (21 in records); browser (local, Chromium): records (phone, laptop), offline-records, two-phones, performance: 11 passed.

**Review round 2 (FAIL, 2 findings from the round-1 fix), both fixed.**
1. After a pax change the rescaled rows stayed "Not saved yet" (a pax change saves only the header, so no table answer cleared them): a rescaled row's state now follows the pax save itself, and an e2e step checks row 1 says "Saved" once the sheet does.
2. A row moved during a save took the answer's newer version while keeping its own older values, so the next save could overwrite another phone's edit: a row moved or rescaled here but not edited keeps the version it was sent with, so the server keeps the other edit and takes only the order (unit tests in `record-lines.test.ts`).

**Tests run after round 2.** Unit (record lines) 14 passed; browser records, offline-records, two-phones, performance: 11 passed.

**Merge note.** CI's integration job failed twice before any test ran: GitHub's runner image carries a Microsoft apt source that began answering 403 on 13 Dec 2026, which stopped `apt-get update` while installing PostgreSQL. The workflow now drops that source first (nothing is installed from it).

## 15b: Costing (ADR-0025)

**What changed.**
- `ingredient_rates` (the college's rate, history kept), rate copies and amounts on sheet lines, and `costing_version` on records (migration `20261214100000_costing`, down step tried locally).
- One costing function in `packages/shared` (exact integers, half-up per line), used by the phone, the server, the professor's review and the PDF.
- Catalogue: each ingredient shows its college rate; a catalogue editor sets a new one (in a unit of the ingredient's kind) and sees the earlier ones.
- Sheet: each row shows its amount; the editor has the rate (price for a pack, pack unit, where it came from), "Use the college rate", "No price needed", and the amount with its working; under the table, the ingredient cost, the cost per portion at the sheet's pax, and which lines are missing. Submit warns about missing rates and goes ahead.
- Read-only (professor, submitted sheet) and the printed journal show the amounts as saved; sheets from before costing show none.

**Tests run.**
- Unit, costing: 8 passed (packs, g/kg, ml/l, pc/dozen, tsp, half-up rounding, exact decimals, missing and mismatched units, rupees in and out).
- Integration: records 24 passed (rates copied at creation, a later rate changes no sheet, pax rescales amounts, the student's own rate, no price needed, an older app's save keeps the rate, mismatched units not costed, a line over ₹1 crore refused, a rate in an unknown unit refused, only editors set college rates, in a unit of the ingredient's kind); journal 12 passed (rates, amounts, total and per portion printed; older sheets print no cost).
- Browser, local, Chromium: `costing.spec.ts` (laptop and phone) from the catalogue rate to the submitted sheet; records, two-phones, offline-records and performance still pass.

**Review round 1 (FAIL, 7 findings), all fixed.**
1. A record kept on the phone by the app before costing could crash the table or show ₹NaN offline: lines and units without the new fields are filled in where they enter (`fromServer`, the read-only view), and the costing treats a missing rate or a unit without a factor as not costed (unit tests on lines and units in the old shape).
2. A table kept on the phone by the older app could wipe the stored rates on its first sync: a missing rate or "no price" field now falls back to the server's (`linesFrom`, moved to `record-lines.ts` with unit tests).
3. The ₹1 crore refusal also fired when a record was made or its pax changed: it now refuses only a table save, where the student typed the rate; elsewhere such a line is left not costed (integration test).
4. "College rate" was taken from the phone: the server keeps it only when it is one of that ingredient's college rates, else stores it as the student's own; the editor offers "College rate" only through "Use the college rate", and changing the ingredient drops the old one's college rate (integration test).
5. The phone's limits differed from the server's: rupees up to ₹10 lakh a pack, packs rounded to 3 decimals by one shared function on both sides, the ₹1 crore check in the editor, and a refused rate shows on the price.
6. A submitted sheet said "No rate" beside a rate: it now says why a line is not costed (no quantity, a rate in another kind of unit).
7. The person's data bundle left out the rates they researched: it now carries every costing field (bundle test).

**Tests run after round 1.** Unit 188 passed; integration 386 passed; browser costing, records, two-phones, offline-records, performance: 13 passed.

**Review round 2 (FAIL, 2 findings), both fixed.**
1. The round-1 check of "college rate" also relabelled stored rates as "other" when a save left the rate out (an older app, or a table replayed from a phone): a rate left out now stays as stored; only a rate sent as "college" is checked, against the ingredient the server resolved (integration test asserts the lines sent without a rate keep theirs).
2. A line over ₹1 crore that the server left uncosted still showed its figure on screen: the shared costing now calls it `too_much`, so every screen, the summary and the server treat it alike (unit test).

**Tests run after round 2.** Unit (costing, record lines) 27 passed; integration 386 passed; browser costing and records 6 passed.

## 15c: Recipes, courses and professors' editing

**What changed.**
- Courses per college (`courses`, migration `20261214110000_recipes`, down step tried locally): the Indian serving order by default, beverages split three ways, cold alcoholic not offered. Seeded for new colleges and, after each migration, for colleges missing a default.
- Dishes gain a course, the college's standard method and a preparation time; every save is kept (`dish_revisions`) with who saved it. The catalogue lists each dish's course and whether its recipe is ready, its method missing, or no recipe yet; the API also counts ingredients without a college rate.
- A new sheet keeps the dish's method as its reference (`work_records.reference_method`); the editor shows it open while the student has written nothing, with "Start from the reference method", which asks before replacing their own text.
- Professors edit recipes, ingredients and college rates by default (Kishan, 14 Dec 2026): `catalogue.edit` is on the Professor role, and the principal's switch on a professor now takes it away from that person only (a deny grant; turning it back on revokes the deny). The catalogue's read-only note is reworded for whoever lacks the permission.
- Correction to the plan: a recipe already holds up to 200 ingredient lines (the check is `position <= 199`), so no limit had to be raised.

**Tests run.**
- Integration: catalogue 19 passed (default courses and order, alcoholic not offered, course/method/preparation time kept, a save without them keeps them, recipe status and unrated count, every version kept with its author, another college's course refused); people (a professor edits by default; a deny takes it away at once and its revocation gives it back; the same answer twice is refused); records (the reference method is copied and a later edit changes no sheet; a professor whose permission was taken away cannot decide ingredient requests).
- Browser, local: `recipes.spec.ts` (phone and laptop) from the catalogue to the student starting from the reference; `catalogue.spec.ts` now shows a professor can change the catalogue by default and a student only reads it.

**Review round 1 (FAIL, 4 findings), all fixed.**
1. A dish saved before the course list had loaded lost its course: the dish form now waits for the courses, as it does for the units.
2. Grant changes were not fully audited: a grant that ends the opposite one now audits that ending, and every revocation records whether it gave a permission back (a deny) or took one away (an allow).
3. The docs said a course the college does not offer takes no dish on a menu, before anything enforced it: they now say the planner refuses such dishes, which slice 15d does on every save of a menu.
4. A people screen kept from before could flip the switch's meaning: a grant must now say allow or deny, so such a screen's request fails instead (integration test, with allow then deny ending and auditing the allow).

**Tests run after round 1.** Integration: people, catalogue, records 82 passed. Browser: catalogue and recipes 10 passed.

**For Kishan.** On the Professor role, `catalogue.edit` covers more than recipes and rates: the Excel catalogue import, archiving and restoring items, and deciding students' ingredient requests. Every save of a recipe keeps a full copy (method included), with no limit.

**CI note.** The 60-line speed check on CI measured 200 ms against its limit of under 200: each line was costed twice on every redraw (its row and the summary). The table now costs each line once per change of the lines and reuses it for both.

## 15d: The practical planner

**What changed.**
- Labs per college (`labs`, migration `20261214120000_planner`; up, down and up again tried locally). The principal adds and renames them (`/api/labs`, audited); staff read them.
- A practical has a lab (optional), an end time, its own pax, and a time students see it from: now, a set time (scheduled), or none yet (a draft only staff see). Every session made before this migration counts as published when it was made.
- A menu holds up to 40 dishes (was 6), grouped by course in the college's serving order. Each dish keeps its course on this menu, its own pax (or the practical's), a team size (3 by default) and a note for this practical. A sheet starts at the dish's pax, else the practical's, else the recipe's base pax, with the recipe's quantities scaled to it.
- The planner is a page (`/sessions/new`, `/sessions/:id/plan`, `/sessions/:id/copy`) in place of the old session sheet: when and where; the menu by course with a dish panel (search this course or all, tick several up to the room left, make a missing dish by name with no recipe yet); a recipe badge on each dish that opens the catalogue's dish form in place; "Paste a menu", read on the device (course words, common misspellings fixed, Date and Pax lines), which adds the dishes and makes the missing ones; "Copy a past practical"; places against the batch's students and the dishes whose recipe is incomplete, shown before publishing.
- Rules on the server: a dish of a course the college does not offer is refused; a practical with no dish can only be a draft; a dish students have started stays on the menu; a published practical stays published; two practicals in one lab at overlapping times are refused as a clash unless the planner books anyway, which is recorded. Students see neither drafts nor practicals before their time, and cannot start a sheet for one.
- `packages/ui` TextField takes a label with a part only screen readers hear, so each dish's short "Pax" label is still unique when heard.

**Decisions taken, reversible.**
- The clash check covers the lab only. Two practicals of one batch at the same time are not warned about.
- Replacing a dish is remove, then add. A dish students have started cannot be removed.

**Tests run.**
- Unit: the menu reader, 3 (on Kishan's example menu).
- Integration: sessions 20 passed before the review (labs, 40 dishes with their fields, draft and scheduled hidden from students, the lab clash and booking anyway, a course not offered refused, a started dish kept, the dish's pax on a new sheet). The full integration suite passed (396) before the screen work.
- Browser, local, phone and laptop: `sessions.spec.ts` and `planner.spec.ts` (above in TEST_PLAN). The accessibility sweep on the phone, with the planner's two addresses added: 15 passed. Offline states: 3 passed.
- Rendered screens inspected: the planner on a laptop (Chromium) and an iPhone 13 (WebKit). Fixed from what they showed: the practical's pax label and each dish's pax label wrapped over three lines, and the "Note for ..." button was long; two buttons' spoken names did not contain their visible words (found by the accessibility check); the dish panel let more dishes be ticked than the menu had room for.

**Review round 1 (FAIL, 9 findings), all fixed, each with a test seen failing first.**
1. A dish from a course the college does not offer got onto a menu when the menu put it in another course, or none (the pasted line "Soup: Beer" did it). Now the dish's own course counts too, on the server and in the paste reader.
2. A published practical could be turned back into a draft. Now it stays published: a change to draft or to a later time is refused (J3.6).
3. Sessions made by the demo fill would have been drafts. `published_at` now defaults to the moment a session is made, and only the planner's draft leaves it empty (the 15d migration has not run on dev or prod, so it was corrected in place and re-run locally).
4. Lab clashes booked anyway went into the audit log as sentences naming the other planner. Now only the other practicals' ids are kept.
5. A draft was a second "draft" beside the session status that already had one. Now a draft's status is `draft`, publishing it writes a `status_events` row, and the change audit keeps the lab, end, pax and publish state from before.
6. Two planners booking one lab at the same moment could both miss the clash, and a sheet could be started on a dish being taken off the menu. The clash check now holds a lock per lab, a change holds the session row, and a new sheet checks the menu again under that lock.
7. A practical with a started dish whose course was later switched off could not be changed at all. A dish already on the practical now stays, as an archived one does.
8. A change that left out the new fields (a screen still on the old code) wiped the lab, end, pax and each dish's settings, and published a draft. Now what a change leaves out stays.
9. J3.6 and J3.7 are named by tests.

**Tests run after round 1.** Unit 193 passed. Integration 401 passed (sessions and records 52). Browser, local: `sessions.spec.ts` and `planner.spec.ts` passed; the planner test now plans as a professor of the batch (the principal's list of the shared local test college had grown past one page).

**Review round 2: PASS.** Two notes, not blocking: a hand-made request (not the screen) could file a dish already on the menu under a course not offered; the started-dish check reads the menu just before taking the lock, a gap of milliseconds.

**After round 2, before merging.** Every dish already on a menu would have got a team of 3, which slice 15e turns into places: an old practical, where a whole batch could cook any dish, would have been capped at 3 a dish. The team size is now empty (no limit) on those, and on a menu sent as a list of dishes; the planner sets 3 unless told otherwise, and shows "Any" for a dish with no limit. The 15d migration still has not run on dev or prod, so it was corrected in place. Integration (sessions, records) 52 passed, unit 193, browser sessions and planner passed.

**Found on CI, fixed before merging.** A new practical's day started as the device's date, not the college's: on a phone whose clock is still on the day before (CI runs in UTC; at 04:14 in India it was the 13th), "today" planned yesterday's practical. The planner now starts from the college's day as the server gives it. The browser test's professor now uses a phone set to a zone 11 hours behind UTC, so it catches this at most hours; it failed without the fix and passes with it.

## 15e: Picking dishes with places

**What changed.**
- Each dish's team size is its places. A student takes a place by opening the dish (making their sheet); under a lock per dish, so two students at the same moment cannot both take the last place. A student may cook more than one dish. A dish with no team size (menus from before 15d) takes anyone.
- Picking is open from when a practical is published until 30 minutes after its start: the principal's new setting `practical.picking_minutes` (Settings, "Practicals"; 0 keeps it open), as Kishan decided on 14 Dec 2026, adjustable. A sheet already made always opens.
- After picking has closed, or on a full dish, a professor puts a student on a dish (`POST /api/records/assign`, audited `record.assigned`); staff are not stopped by the places. Its screen comes with the professor's live view (15f).
- Students see today's menu by course, each dish with its places taken ("1 of 2 places taken"), a full dish greyed with the reason, and the time picking closes. Sessions now carry the places taken per dish (a count, never who) and when picking closes.
- The integration tests' throwaway colleges keep picking open (0), because they plan practicals at set times of any day; the tests of picking set 30 themselves. The browser tests run with the college default: their practicals start now (`nowInCollege()`), as on a real day, locally, on CI and on live dev alike.
- The security field tables now list the planner's fields from 15d too.

**For Kishan (a change of an existing rule).** Before, a student could open a sheet for any practical of their batch on any later day, to catch up on a missed lab. With picking closing 30 minutes in, a student who missed it is put on a dish by the professor. Set 0 in Settings to keep the old way.

**Tests run.**
- Integration: sessions and records 55 passed (places and the last place raced by two students; a full dish; more than one dish each; picking closed on yesterday's practical and open with 0; the professor putting students on a dish past the places, audited; only a student of the batch and a dish on the menu; the setting is the principal's, 0 to 1440).
- Browser, local: `picking.spec.ts` passed (laptop). Rendered and inspected: the student's board on a laptop (Chromium) and an iPhone 13 (WebKit).

**15e review round 1 (FAIL, 5 findings), all fixed.**
1. The browser tests planned practicals at 09:30 and only passed because the seed turned picking off; on live dev (the college default, 30 minutes) most would fail after 10:00. They now start their practical now, and the seed sets nothing; the local demo colleges' setting was taken back to the default. 11 specs changed; all passed locally with the real rule.
2. After picking closed, a dish from the syllabus could no longer be had: the professor can now put a student on a syllabus dish when the practical allows one (test seen failing first).
3. A blank picking field in Settings saved 0, "never closes": a blank is now sent as nothing, and refused.
4. A phone whose clock ran ahead greyed the dishes out before the college's time: the note still says when picking closes, but only the server's answer stops a student.
5. A dish put on the menu between a student's two reads (picked from the syllabus a moment before) could skip its places: the sheet now always reads the menu row under the lock and counts places whenever the dish is on it.

**Tests run after round 1.** Integration: sessions and records 56 passed. Browser, local, with the real 30 minutes: costing, journal, my-records, picking, recipes, records, reviews, showcase, two-phones (laptop), offline-records and performance: 15 passed.

**15e review round 2 (FAIL, 2 findings), fixed.** `sharing.spec.ts` also planned at set times (08:00 and 14:00) and was missed: its two practicals now start now. The SECURITY row for "put on a dish" now says a syllabus dish too.

**15e review round 3: PASS.** A full local run of the laptop browser suite with the real 30 minutes: 72 passed, 12 skipped (phone-only and Chromium-only checks).

**CI.** The merge of 15d to main was not deployed: its phone browser job reached the job's 20-minute limit and was stopped (every other job passed). The browser jobs now have 30 minutes; 15d reaches dev with 15e.

## 15f: The professor's live view, clickable dashboard, phone layout

**What changed.**
- A live view of a practical for the professors of its batch and the principal (`GET /api/sessions/:id/live`, `/sessions/:id/live`): each dish with its places and students, each sheet's status (writing, handed in, reviewed), its lines without a price (costing not complete) and its photos; the students with no dish yet, each with a dish to choose and "Put on the dish" (15e's assign). It refreshes every 15 seconds. Reached from a professor's Today card ("Live view") and from the practical's page once published. Students' names are their professors' to see already (reviews, attendance).
- The principal's dashboard numbers open their lists: students and professors (People), records this week, waiting and turnaround (the review queue, for reviewers), attendance. `StatTile` in `packages/ui` takes `onOpen` and is then a button.
- Phone layout: a temporary check opened 23 main screens as a student, a professor and the principal on an iPhone 13 (WebKit) and listed anything wider than the screen: nothing was. The planner, the student's menu board and the live view were also looked at with data, on a laptop and the iPhone.

**Tests run.**
- Integration: sessions 29 passed (the live view: who is on which dish, the unplaced, students refused).
- Browser, local: `live.spec.ts` passed (laptop). Rendered and inspected: the live view on a laptop and an iPhone 13.

**Not checked.** The phone check used test accounts with little data: a screen with long real data (a long review list, a long journal) may still be wider than a phone; the record editor was checked in 15a.

**15f review round 1 (FAIL, 3 findings), fixed.**
1. Who may see the live view was tested for a student only: now also a professor of another batch (404), another college (404) and the principal (200); and the counts with a line needing no price, a removed line, and photos still uploading or of another kind (only ready dish photos count).
2. The clickable dashboard had no test: the browser test now opens Attendance and People from their numbers, and checks the review numbers are not buttons for a principal, who does not review by default.
3. Today offered "Live view" on a draft, where putting a student on a dish is refused: it is offered on published practicals only (the browser test plans a draft beside it, and failed without the fix); the live view of a practical not yet published says so instead of the put-on-a-dish controls, and an empty menu says it has no dishes.

**Tests run after round 1.** Integration: sessions 33 passed. Browser, local: dashboard and live passed.

## 15g: Attendance opening and closing by itself, the lab screen, outside activities

**What changed.**
- A new setting, `attendance.auto_minutes` (15 by default, Kishan's reversible default; Settings › Attendance; 0 is by hand only). From that long before a session starts until that long after, the professor's attendance page and the lab screen open the window by themselves; a window opened in that time stays open until its end, however early it was opened. At any other time a window is opened by hand for `attendance.window_minutes`, as before. Closed by hand, it stays closed for that visit.
- The roster tells the screen the session's start and the two times. The settings form sends the new field; a screen from before that leaves it out keeps it as it is, and a blank is refused.
- The lab screen (`/sessions/:id/screen`, "Lab screen" on the attendance page): the code large, the batch and day, how many are here (never who), when it closes, and the way back. It refreshes every 5 seconds, so a window that closes at its time goes from the screen too. On a wide screen the code and the count are side by side. For an outside activity, the professor's phone at the venue is the screen.
- The integration tests' throwaway colleges open attendance by hand only (0), like picking; the tests of this slice set 15. The browser test of attendance by hand starts its session three hours from now, so it never opens by itself under the test.

**Tests run.**
- Integration: attendance 20 passed (a window opened at the start closes 15 minutes after it; yesterday's opens for its own minutes; 0 gives no times; the setting kept when left out; 61 refused).
- Browser, local: `lab-screen.spec.ts` and `attendance.spec.ts` passed (laptop). Rendered and inspected: the lab screen on a laptop (side by side) and an iPhone 13.

**Not checked.** A real lab TV and a real scan from a phone at a distance; the code's size was chosen to fill most of a screen's height.

**15g review round 1 (FAIL, 6 findings), fixed.**
1. Closing attendance early inside the time around the start reopened it (the page had not opened it itself, so it tried). Now the server decides: a screen's automatic open (`?auto=1`) is refused once any window was opened around this start, so closing early holds; only the professor opens it again. Browser test: closed early on the attendance page, still closed after 6 seconds and a reload.
2. The device's clock decided when to open, and the server quietly opened a 10-minute window if it was a little early. Now the roster and the lab screen carry the server's time, and the server refuses an automatic open outside the time around the start (`not_now`).
3. The lab screen downloaded the full roster (names, URNs, flags) and the window's secret, from which codes for the whole window can be made. It now asks a narrow endpoint for the code the server made and the counts only, and stops asking when attendance is over. Running in a staff session on a shared computer remains: a display-only sign-in is for Kishan (SECURITY.md, "Lab screen").
4. Opened by hand late in the time around the start, a window could last 60 seconds: by hand it now lasts until the end of that time or its own minutes, whichever is later (SPEC J6.10 updated).
5. Tests now prove what they claim: the setting kept when left out (stored 20, kept 20), the default 15 for a college that never chose, the lab screen without names (browser and API), and closing early.
6. The lab screen showed "not for you" for a session that does not exist, and a failed refresh hid a working code: it now shows "no such session", and keeps the code with a note while the server cannot be reached.

**Tests run after round 1.** Integration: attendance 21 passed. Browser, local (run alone, one at a time): attendance, lab screen and live passed; the phone accessibility sweep 15 passed; offline states 3 passed (a first run with a slow start failed one screen not touched here, and passed alone).

**15g review round 2 (FAIL, 2 findings and a missing test), fixed.**
1. A window opened by hand before the time around the start, then closed early inside it, could be opened again by a screen: a window closed by hand inside that time (before its own end) now counts too; one that ran out at its time does not. Integration test, seen failing first.
2. When the connection stalled, the lab screen kept showing a code the server would soon refuse: a code more than 5 seconds old is replaced by "Reconnecting…" until the server answers again.
3. The rule "by hand around the start: until the end of that time or its own minutes, whichever is later" is now tested (40 minutes).

**Tests run after round 2.** Integration: attendance 23 passed. Browser, local: attendance and lab screen passed.

## 15h: The photo wall, and outside activities with dishes

**What changed.**
- The live view has a photo wall (a tab beside "Dishes and students"): every ready dish photo of the practical, grouped by course in the college's serving order and by dish, each with its student's name; a photo opens the sheet. The live endpoint returns each sheet's ready dish photo ids (the photos are served by `/api/media/:id`, which checks who may see them, as on the sheet).
- An outside activity may now have dishes (Kishan, 13 Dec 2026: food cooked at an outside institution is recorded as in a lab, with photos). With none, it takes attendance only, as before. The planner shows the menu for both kinds; Today offers the dishes to students and the live view to staff when an outside activity has some. Non-food work can be recorded by giving the activity a dish of its own name with no recipe. (A record with no dish at all would need a database change across every record path; not done.)
- SPEC J3.5 changed accordingly (its test now checks an outside activity takes dishes and that its students record them; with none, nothing to record), and J3.10 added.

**Tests run.** Integration: sessions, records, attendance 84 passed (photo ids: only a ready dish photo; outside activity with a dish recorded; without, refused). Browser, local: live (a photo uploaded by the student appears on the wall with its student, loads, opens the sheet), picking (an outside activity's dish opened from Today), sessions, planner passed.

## 15i: The editable Word record

**What changed.**
- "Download as Word" on My records: every sheet of the student's in one .docx (J4.13), made on their device from what the app shows them: each sheet's dish, day, pax, cooking time and temperature, status, the ingredient table with amounts and the total, the method, notes, feedback once signed off, and the sign-off. Changing the file changes nothing in the app. Photos are not in the Word file (the PDF journal has them).
- `packages/shared/src/word.ts` writes the file with no library: a .docx is a zip of three XML parts, stored here uncompressed; text is escaped and characters XML refuses are dropped.

**Tests run.** Unit: `word.test.ts` 2 passed (the three parts, each CRC checked against Node's own, escaping, page breaks, the zip's directory). Browser, local: `my-records.spec.ts` downloads the file and finds the submitted sheet's dish and method in it.

**Not checked.** Opening the file in Microsoft Word itself (the file follows the Office Open XML parts Word needs; checked here by structure only), and LibreOffice or Google Docs.

## 15h (continued): The college's default look

**What changed.** The principal chooses the college's default look on Appearance ("The college's look"; `PUT /api/settings/appearance`, `settings.manage`, audited; setting `appearance.default_theme`, Mise unless chosen). The start-up answer carries it; a device with no look of its own shows it at once and keeps it for its next visit (also read before the first paint by `public/theme.js`); a look chosen on the device still wins (J1.14).

**Tests run.** Integration: the principal sets it, a professor cannot, a theme name of the wrong shape is refused, every visitor of the college gets it, another college keeps its own, the change is audited. Browser, local: with the college's look sent as Saffron, a student's device shows Saffron and keeps it; with Nordic chosen on the device, Nordic stays. (The browser test changes the start-up answer it receives rather than the shared test college, which other tests use at the same time.)

## 15g (continued): A lab's screen that follows the lab

**What changed.** As agreed in the prototype review (a lab's screen, signed in once, showing the code during each practical's window with no professor involved): `/labs/:id/screen` asks `GET /api/labs/:id/now` once a minute which of today's published practicals in that lab is around its start or under way (of those the signed-in staff take attendance for), shows that practical's lab screen, and moves to the next by itself; between practicals it says when the next one starts. A practical's lab screen in a lab offers "Follow this lab all day". The same staff-session caveat as the practical's lab screen applies (SECURITY.md, "Lab screen").

**Tests run.** Integration: the lab shows the practical under way, to its professor and the principal; a student is refused; an unknown lab is 404. Browser, local: a professor's computer on the lab's screen shows the code by itself, the count, and no "follow" link (it already follows).

**15h review round 1 (FAIL, 7 findings), fixed.**
1. Back to back in one lab, the lab's screen kept showing the first practical through the second's attendance time: it now prefers the practical whose time around its start covers now, then one under way (integration test with two back to back, seen failing first; also another batch's practical in another lab is the principal's to see, not the professor's).
2. "Follow this lab all day" made leaving a staff session open on a lab computer the intended use, against SECURITY.md's interim rule: the link is gone, a lab's screen offers no way into the staff app, and the per-lab screen waits for Kishan's decision (SPEC J6.12, SECURITY.md).
3. Choosing only light or dark stored a look of the device's own, so the college's look never reached that device: light or dark now keeps the look as it is; "mise" kept that way before this change no longer counts as a choice (a theme card now marks a real choice); the note on Appearance corrected. Browser test.
4. The Word download asked for every sheet at once (a long course could pass the rate limit of 300 a minute): it now asks once, `GET /api/records/mine/full`, which returns the student's own sheets, each exactly as the sheet's own route shows it to them (round 2 found six at a time still passed the limit over a minute).
5. Dates in the Word file were the UTC day: the device's own day.
6. DATA_MODEL, SPEC section 9 and the ASVS note still said outside activities have no dishes: corrected.
7. The lab's screen never said when the next practical starts (it showed the next one's closed screen hours early): between practicals it now says when the next one starts.
Also: the Word table gets the column grid Word's format asks for.

**Tests run after round 1.** Unit 2 (Word). Integration: sessions 37 passed. Browser, local: appearance 4, lab screen 2, live, my records passed. (The new appearance test waits for the session cookie before loading a page: it arrives a moment after the home screen.)

**15h review round 2 (FAIL, 1 finding), fixed.** Six at a time still sent more than 300 requests a minute for a long course: one route now returns all of the student's sheets (integration test: their own, as their list has them, none of another student's; a professor is refused). Browser: the Word download passed.

**15h review round 3 (FAIL, 1 finding), fixed.** The route for all of a student's sheets costs a few queries per sheet and had only the general limit: it now has its own, 10 an hour per sign-in, like the PDF journal (integration test: the 11th in an hour is refused).

**CI (security scan).** Semgrep's audit rule flagged the Word file's text escaping (four chained replacements, correct but in the shape it warns about): it is now one pass with a character map, as the branding and web modules escape. Unit test unchanged and passing.

## 15j: A lab's own screen, signed in by a pairing code (ADR-0026)

**What changed (Kishan, 14 Dec 2026, "Display-only lab login").**
- Academic › Labs (new, for the principal): add a lab, archive or restore it (the planner's labs had no screen to add them since 15d), and each lab's screens: add one and its one-time pairing code shows once (8 characters, 15 minutes), with the address to open on the device; each screen shows whether it is paired and when it was last seen; switch one off.
- `/lab-screen` on the lab's device, signed out: type the code once; from then on it shows that lab's current practical's code (opening attendance by itself around the start), the batch and day, how many are here, or when the next practical starts. Its token is its own (HttpOnly, SameSite=Strict, host-only, stored hashed) and opens nothing else.
- New table `lab_screens` (migration `20261215090000_lab_screens`), RLS like every tenant table. The staff-session lab screen for a whole lab (`/labs/:id/screen`, `GET /api/labs/:id/now`) is replaced by the device; the practical's own screen for a professor's phone stays.
- Docs: ADR-0026, SPEC J6.12, DATA_MODEL (table and PII), SECURITY ("Lab screen"), TEST_PLAN.

**Review round 1 (FAIL, 6 findings, all fixed).**
1. The device token never changed, so a copied cookie worked for ever: it now changes every minute (the one before is accepted for 30 seconds), and an older one coming back switches the screen off and audits `lab_screen.cloned`.
2. Windows the device opened were recorded as opened by the principal who registered it: `attendance_windows.opened_by` may now be empty with `lab_screen_id` set (one of the two always is), and the audit actor is the system.
3. Pairing tries were counted per college, so anyone could use them up: now 20 per address per 15 minutes.
4. A screen of an archived lab still worked: now refused; Academic › Labs lists archived labs' screens so they can be switched off.
5. On https the plain cookie name was also read: now only `__Host-praxis.lab`.
6. DATA_MODEL lacked PII rows for the screen's name and hashes: added.

**Review round 2 (FAIL, 1 finding, fixed).** A new token was in force as soon as it was made, so one lost answer (Wi-Fi dropping, a screen sleeping) left the device with a token treated as a copy 30 seconds later: a real screen switched off and a false alarm. Now the new token is only offered; it takes over when the device sends it back, the old one works until then, and an offer not taken up in 30 seconds is replaced and remembered as spent. A failing test came first (a lost answer, the old token minutes later: 401 before the fix, 200 after).

**Review round 3 (FAIL, 1 finding, fixed).** A browser writes cookies to disk every 30 seconds or so, so a lab PC restarting after a power cut could come back with the token before the current one, and the screen was switched off as a copy. Now the previous token, late, is refused (409, "in use on another device", nothing switched off) while the current one is in use, and becomes the screen's token again once the current one has been quiet for 90 seconds; the dropped token is spent, so a real copy is still caught when it comes back. The device page shows the in-use message and asks every 15 seconds. A failing test came first (401 before the fix).

**Tests run.** Integration: attendance 33 (round 3 added: a device restarted with the previous token gets the screen back once the current one is quiet, with no copy alarm, and the dropped token then switches the screen off; a copy of the previous token is refused while the screen is in use). Round 2 added: a lost answer keeps the screen and a fresh offer takes over, with no copy alarm; a copy that took over the screen's offer switches the screen off). Round 1 added: a window the device opens names the screen, not a person; an archived lab's screen refused; a copied token switches the screen off after the grace; another college's host refuses both code and cookie; the 21st try from one address refused while another address still gets its own). Before round 1, attendance 26 (pairing: only the principal registers, a wrong code and an unpaired device refused, the code works once and in any case, the cookie HttpOnly and SameSite=Strict; the device shows the code and counts with no secret and no names, its cookie opens no staff route, switched off it is refused, the list shows it switched off; an expired code refused; two practicals back to back: the second's window opens on time; between practicals, when the next starts), sessions 37. Browser, local: the principal adds a lab and a screen on Academic, a device with no sign-in pairs and shows the code and count by itself, switched off it asks for a code again.

## 15k: Demo photos and the demo mark

**What changed (Kishan, 14 Dec 2026, "Free stock photos": CC0 food photos and a temporary logo marked demo).**
- `pnpm admin demo:photos --host …` (RUNBOOK): only a demo college (slug ending in `demo`). Each record of a dish one of three bundled CC0 photos shows (dal tadka, palak paneer, and a vegetable biryani for the vegetable pulao) gets one, compressed like any upload and marked "Demo photo (CC0)" (CC0 needs no credit, so no creator's name goes into a college's data). Run again, it adds nothing. Creators, sources and licences: `apps/api/demo-photos/CREDITS.md`. Photos of dishes the demo does not cook (gulab jamun, kheer, samosa) or mostly of another dish are left out: a wrong dish's photo is worse than none. On the VM it runs in the api container (RUNBOOK), which holds the files bucket's settings.
- The college has no logo upload (its mark is a monogram from its name), so the temporary logo is that monogram with a DEMO band, on a demo college only: in the app (sign-in, header) and on the home-screen icon. Bootstrap carries `demo`. When the college's own logo arrives, a logo upload is a separate piece of work.

**Tests run.**
- Integration: demo fill 7 (2 new: a non-demo college is refused; photos go only on the dishes they show, are ready, credited, owned by the record's student, stored with their small copy, and a second run adds none). Platform: a demo college's bootstrap and icon say demo, another college's do not.
- Local run: a new synthetic demo college filled (110 records), `demo:photos` added 27 and then 0; a stored photo looked at.
- Screens looked at: the demo college's sign-in (mark with DEMO band) and its icon, with Android's safe circle drawn over it (initials and DEMO inside).

**Review round 1 (FAIL, 3 findings, fixed).**
1. On the VM the admin container has no storage settings: the command now runs in the api container (RUNBOOK), with no change to the compose file.
2. The biryani photo is a vegetable biryani: it now goes on the vegetable pulao, not the chicken biryani; the plate photo, mostly paneer curry, is dropped.
3. Android crops a maskable icon to a circle: the DEMO band and the initials now sit inside it.
CI then found the in-app band failing the contrast check in the Glasshouse dark look (its surface colour is see-through): it now uses the accent pair reversed, which passes in every look (the theme and Glasshouse accessibility tests, phone and laptop, pass locally).
Also taken from the review: the rows say "Demo photo (CC0)" and name no creator (CC0 needs no credit; the names stay in CREDITS.md).

**Not checked.** The photos on dev or prod: the demo college is on prod (`praxis-demo`), so running `demo:photos` there waits for Kishan's word on the prod release.

## Release

v0.2.0 (commit dbb23a1, the image dev ran) released to prod on 14 Dec 2026 with Kishan's word ("release to prod") and his approval of the production deployment: backup, migrations, every service healthy. Checked from outside: `/healthz`, `/readyz` and `/version` (digest `sha256:780efa7e…`) on `praxis-kle` and `praxis-demo`; the demo college's bootstrap says demo and its icon carries DEMO. `demo:photos` on `praxis-demo` (in the api container through SSM): 39 added, then 0.

## 15l: Fixes from the acceptance review (14 Dec 2026)

Kishan asked for an independent, user-level check of the released app before his own review. Two testers drove real browsers on live dev (fictional College A): the whole practical lifecycle as principal, professor and student on a laptop and a Pixel 7 size, and a student on the low-memory Android emulator (oldphone2gb, Chrome 113, 2 GB). Prod was checked from outside only. Screenshots: the session's scratchpad (`acceptance/web`, `acceptance/android`).

**Defects found and fixed (each with a test seen failing first).**
1. Every refusal on dev and prod came back in Fastify's own shape (`error: "Forbidden"`, the code in `code`), because the error handler was set after the awaited web-build plugin had settled the routes. The app reads the code from `error`, so the passkey check before signing off a review never opened (a professor was stuck), and the planner's "book anyway" and offline sync's "locked" never recognised their answers. The handlers are now set before any route; a test with the web build served checks the shape.
2. With that handler now live in deployments (review): a reply that breaks its own schema is a logged 500, which phones retry, not a final 400; the photo upload's "busy" is a 503 with `retry-after`, not a 500.
3. Planner: a catalogue dish with no course, added from "All courses", went under "No course" instead of the course the panel was opened for.
4. Dashboard: the attendance tile opened the students' scanner (refused for the principal); it now goes to "Attendance by batch" on the same page. The browser test had asserted the old address; corrected.
5. Written text (method, notes, feedback, announcements, rights, share caption) was in a monospace font; only the paste boxes keep it.
6. Lab screen: switched off, it kept the lab's name and asked the server every few seconds; now it shows the pairing form under the plain title and waits for a code.
7. "New announcement" showed on a student's no-permission page; the audit page offered "Back to Settings" to people without Settings; the staff inbox spoke of "your records"; the costing note on a professor's view said "You can still submit"; the planner's incomplete-recipe warning said sheets start without quantities (they start from what the recipe has).
8. Today said "Continue" for a dish already handed in; it now says "See your …".
9. Ingredient editor on a phone: the pack-unit list was cut short; the price now has its own row.
10. PDF journal: a section title could end a page alone; titles now stay with what follows.

**Looked at and left as they are (decisions or limits, for Kishan).**
- Photos open the camera only (J5.3 "camera-first"); a gallery choice would be a change of rule.
- The Word file has the student's work, not marks or photos (the PDF has those).
- Android Back with a panel open goes to "Leave without saving?" (no work is lost) instead of closing the panel; changing it touches every panel's history handling, so it is proposed as its own piece of work.
- Dashboard: students and professors open People unfiltered; review tiles are not buttons for a principal, who does not review.
- Dev's teacher picker lists check-only accounts with the same name (test data).

**Tests run.** Unit 195. Integration 433 of 433 (2 new). Browser, local, phone and laptop: planner, dashboard, lab-screen, announcements, records, costing, reviews, picking (24 passed), then navigation, costing, lab-screen, announcements and accessibility with the new assertions (46 passed; the new navigation test first failed on its own sign-in wait, fixed, then passed on both). Journal render 12, a sample journal looked at.

**After the review (14 Dec 2026).** v0.2.1 (commit c8576ee) released to prod with Kishan's word; the same image as dev; a refusal on `praxis-demo` now answers `{"error":"invalid_code"}`. Scanning with a camera had been tested only by typing the digits: `e2e/attendance-camera.spec.ts` now gives the student's browser a camera that plays a picture of the professor's rotating code, and the student is marked present by reading it (the bundled reader, the iPhone's way, as Windows Chromium has no reader of its own); with a blank picture the test fails, as it should. A real phone's camera is still for Kishan's own check.
