# Phase 23: Functions

Approved by Kishan on 24 Dec 2026 (`docs/phases/PLAN.md`, Phase 23; ADR-0032).

## 23a: the module, who may plan, the prospectus form and the principal's permission

**What.**

- Migration `20261224090000_functions.sql`: `functions` and `function_items`, both tenant tables with the tenant policy; the Chef role for every college there is; two inbox types. Its down step removes all of it, with the functions' history and settings; someone whose only role was Chef is then left with no role (noted in the migration).
- Permissions `functions.read`, `functions.manage`, `functions.permit`. The principal holds all three; a professor gets the first two by the principal's "Plan functions" switch on the People page; the new Chef role holds `functions.read` and `catalogue.read`, is staff (second factor), and is never in a batch.
- `apps/api/src/modules/functions.ts`: the switch (`/api/settings/functions`), setup (`/api/functions/setup`: the number's prefix), list (coming, past), one function with its history, make, save, send, decide, withdraw, cancel, copy, and who may be put in charge. Off, every route but the switch answers 404.
- The permission covers date, timings, venue, price, nature and most guests (`changedTerms` in `packages/shared`, unit-tested): a change sends a permitted function back to the principal with the earlier permission standing; put back, it stands again; refused, withdrawn or cancelled, nothing of it is left.
- Screens: Functions in the menu only while it is on; the list by day with where each stands; the form in five cards with every field of the paper; the standing card with what it means and the buttons that apply; history; Setup; a Functions card in Settings with only the switch; Chef in the Add person form.

**Not in 23a, by plan:** dishes picked from the Catalogue with needs and cost (the menu is typed, one dish a line), the team and duties, what a chef or student sees, issued versions and the printed prospectus, closing, the register and reports. The list is by day, not a month grid.

**Evidence (PC, 24 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format, web build | clean |
| Unit, 43 files | 224 passed; new: `packages/shared/src/functions.test.ts` (what needs the principal again; the prospectus number) |
| Integration, all 45 files | 528 passed. The new `apps/api/test/functions.int.test.ts` (11 tests): off until the principal turns it on, and 404 while off (J13.1); a student and a professor without the grant refused, a chef reads an empty list and nothing of people, practicals or sheets, a professor with the grant plans but cannot permit, only a planner is put in charge, a chef never in a batch (J13.2); numbers in turn with the college's prefix, the mobile kept in digits (J13.3); a lab clash refused, back to back allowed, "Book anyway" recorded, a lab and a place in words refused together (J13.4); sent only when complete, the principal told, refused with a reason the planner reads, permitted, the history in order (J13.5); menu, note and fewer guests stay permitted, a new date goes back with the earlier permission standing, put back it stands again, venue, price and more guests go back (J13.6); withdrawn only by the principal with a reason, nothing of the permission left, a refused change ends it too (J13.7); cancelled with a reason and closed to changes, copied without date, permission or ID tick (J13.8); a stale save refused (J13.9); the other college sees and changes nothing, no inbox entry and no audit entry carries the customer's name, address or mobile, and a change's audit entry names its fields (J13.10) |
| Browser, `e2e/functions.spec.ts`, laptop and phone | 2 passed: the switch in Settings, a new draft, what is missing, save, send, permit, a new date back to the principal, permit, withdraw with a reason, the list; the accessibility check on the page, the dialog and the list |

**Not checked:** on dev, and on a real phone. The practical planner does not warn of a function in its lab (the function's form warns of the practical). A function cannot run past midnight.

**Review of 23a, round 1: FAIL, fixed.** (1) "Permit" permitted the terms as they were at the click, so a planner's change made while the principal read went through unseen, and a function emptied while it waited could be permitted: permit now carries the copy the principal read (409 if it changed) and refuses an incomplete function. (2) A lab id that is not an active lab of the college gave a 500: now 400. (3) A date outside 2000 to 2100 gave a 500: now 400. (4) A refused or withdrawn function holds no booking, so another could take its lab and the first be sent again with no warning: sending checks the lab again ("Send anyway" records it). (5) The inbox entry carried the typed reason, which may name the customer: it now points at the function, where the reason stays. (6) The down step left the functions' history and settings behind: it removes them. Each has a test in `functions.int.test.ts` (14 tests).

**Review of 23a, round 2: PASS.** Left as they are, by the reviewer's own note: a function already booked over one clash is not warned of a second booking in its lab when sent again; the nature of the function, which is free text, is in the inbox entry.

## 23b: the team, what the menu needs, the updates, and what a chef or student reads

**What.**

- Migration `20261224120000_function_team.sql`: `function_duties`, `function_assignments` (with the closing's columns for 23d), `function_updates`, `functions.changed_at` and `actual_pax`, two inbox types. Down step included.
- `functions.read` joins the professor's and student's default roles: by itself it shows only the functions a person is put on.
- `apps/api/src/modules/function-team.ts`: duties, finding people, the team (replaced as a whole, each person told), notes, "I have read this", the needs and cost estimate (the stores' own arithmetic and the shared costing), and who is told of what.
- `functions.ts`: a menu line is linked to a Catalogue dish by name; one function answers as the planner's page or as a team member's, built from separate field lists; a new date, time or venue tells the whole team and a new menu the kitchen; permit, refusal, withdrawal and cancellation tell the team.
- The erasure job deletes a person's assignments and holds them in the locked archive; the access bundle lists them.
- Screens: a function's page in tabs (Plan, Team, What it needs, Updates, History), the team member's page with "I have read this", duties in Setup, Functions in the menu for whoever plans or is on one, a Functions card on the home screen.

**Evidence (PC, 24 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format, web build | clean |
| Unit, 43 files | 224 passed |
| Integration, all 46 files | 540 passed. The new `apps/api/test/function-team.int.test.ts` (9 tests): the nine duties, added and archived by planners only, another college's untouched (J13.11); finding people of the college only, by planners only; staff and a student put on, told at once that it is provisional, a foreign person, a person twice and an archived duty refused (J13.12); a chef and a student read their function with none of the customer's name, address, mobile, payment, price, the VIPs, the planners' note or a URN, the student without arrangements or quantities, the chef with both and no cost, someone not on it gets 404 (J13.13); a menu line linked to its dish whatever its case and spacing, 500 g for 10 scaled to 1 kg for 20 and costed at ₹95, ₹4.75 a head (J13.14); a new menu tells the kitchen only, a new date everyone, a note or arrangement no one, "I have read this" shown to the planner and cleared by the next change (J13.15); notes to planners, kitchen or team read only by those addressed, the inbox without the note's words (J13.16); confirmed on permit, told of another duty, of being taken off (then 404), of a withdrawal and a cancellation; a cancelled function's team stays. Changed on purpose in existing tests: a student and a professor without the grant now read an empty list of functions (200, was 403), and a student's permissions include `functions.read` |
| Browser, `e2e/functions.spec.ts`, laptop and phone | 4 passed: the 23a flow with its history in a tab; the planner's Team and What it needs tabs; a student's own page (duty, Provisional, nothing of the customer), "I have read this", their list; the planner then sees it was read; accessibility checks on each |

**Not checked:** on dev and on a real phone; a real push to a student's phone. The erasure of a person with function assignments is covered by the existing scan test only in that the tables hold no text of theirs; a test of its own comes with the function log (23d).

**Review of 23b, round 1: FAIL, fixed.** No data reached a team member that should not. (1) The team was saved as a whole list, so a planner on an older copy took off people a colleague had just put on, and they were told so: the team now changes one person a request. (2) The first team change in a college with no duties yet would have answered 500: the duties are made before the transaction. (3) An id in capitals was taken for another person: ids are lower-cased at the door. (4) A planner on the team could never be shown as having read it: whoever puts themselves on has read it, and the planner's page has the button. (5) Erasure and the access data had no test: one now erases a student who is on a function (no place left, a row in the locked archive, whose content no role of the app can read, the function untouched) and reads a student's own data (their duty, nothing of the customer). Also: the app may no longer delete an update. `function-team.int.test.ts` has 10 tests.

**Review of 23b, round 2: PASS.**

## 23c: issued versions, the printed prospectus, the signed-copy tick, a period's prospectuses

**What.**

- Migration `20261224150000_function_versions.sql`: `function_versions`; the app may add a version and set the tick, nothing else. Down step included.
- `apps/api/src/modules/function-papers.ts`: a function's versions, issue, the signed-copy tick, one prospectus as a PDF (a version or the working plan), and a period's prospectuses as one PDF.
- `apps/api/src/function-print.ts` and `packages/render-templates/function/documents.typ`: one Typst template for the module's papers, rendered in the API on request as the lab poster is, never stored.
- What is written across a page: DRAFT, NOT ISSUED, REPLACED BY VERSION n, NOT PERMITTED, PERMISSION WITHDRAWN, CANCELLED. So a paper printed after the principal withdraws cannot be taken for a standing permission (Kishan, 24 Dec 2026).
- A version freezes the paper's fields in words, with staff as ids and no team: nothing of a student is in a version, so erasure has nothing to reach there.
- The notes at the foot of the paper are the college's own (`functions.print_notes`), set by the principal in Functions → Setup.
- Screens: a Prospectus tab on the function's page; the notes in Setup.

**Evidence (PC, 24 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format, web build | clean |
| Unit, 43 files | 227 passed; new: what is written across a page (`prospectusStamp`): nothing on the latest version of a standing permission, and a mark on an older version, the working plan, a draft, and a refused, withdrawn or cancelled function whatever is printed |
| Integration, all 47 files | 548 passed. The new `apps/api/test/function-papers.int.test.ts` (7 tests): no version before the permission, issue refused then; version 1, no second version of an unchanged paper, version 2 after a new menu, no issue while a new date waits for the principal, version 3 once it is permitted (J13.17); the tick on version 2 only, by whom, unticked, an unknown version 404 (J13.19); a chef and a student on the team, and another college, get 404 on versions and both PDFs and cannot issue (J13.21); a version and the working plan each come as a one-page PDF, never cached (J13.18); a month's prospectuses as one PDF of two pages, the draft left out, an empty day 404, a period the wrong way round or outside the calendar 400 (J13.20); a withdrawn function's paper no longer in force, not issued again, still printed; the principal's notes, kept when an older screen sends only the prefix |
| Browser, `e2e/functions.spec.ts`, laptop and phone | 6 passed: the new test issues version 1 after the permission, downloads its PDF, ticks the signed copy, with the accessibility check |

A sample page was rendered and read by eye: the college's header, the numbered fields in the paper's order, the signature spaces, the notes, the version line, and "PERMISSION WITHDRAWN" across a withdrawn function's page.

**Not checked:** a printed sheet of paper (Kishan checks a printed copy, as for the journal's designs); the logo on the page (the test colleges have none). What is written across a page is tested as a rule (`prospectusStamp`), and on the page only by reading the sample: the PDF's text is compressed.

**Review of 23c, round 1: FAIL, fixed.** A version issued under one permission printed unmarked after that permission was withdrawn and given again, or after a change of date, price or venue was permitted, still citing the earlier permission; and it could not be issued again, because only the paper's words were compared. Now a version carries the permission it was issued under: printed under another, it says "ISSUED UNDER AN EARLIER PERMISSION" across the page, and a new permission or a new person in charge makes the next version issuable. The working plan printed while a change waits says so in place of "Permitted". A stored version in a shape no longer read answers plainly. Tests: the rule (`prospectusStamp`, 4 unit tests) and, through the API, withdraw, permit again, version 4 (8 tests in `function-papers.int.test.ts`).

**Review of 23c, round 2: PASS.** Taken from its note: a version shows "In force" on screen only while the plan has not moved on from it.

## 23d and 23e: completing a function, the record of functions, the register, the reports, the stores

**What.**

- No migration: the closing's columns came with 23b.
- `apps/api/src/modules/function-records.ts`: completing a function (`POST /api/functions/:id/close`), a person's record of functions and its paper, the register and its paper, the report of who did what and its paper, and the functions to come for the stores.
- Nobody is "worked" by default (Kishan, 24 Dec 2026): the server refuses a closing that leaves anyone unsaid; the screen's "Mark the rest as worked" is one tap and a deliberate one. Nothing is written to attendance.
- The report template gained a size for twelve columns, and a prospectus number wraps after a slash.
- Screens: a Complete tab on the function's page; Register and Reports tabs on Functions, each with a period, a paper and an Excel file, and the period's prospectuses; "Functions" in a student's My records and on a person's sheet, with the record to download; "Functions to come" on the Stores screen.
- Changed from the plan: the record of functions is its own paper, not a page of the PDF journal (ADR-0032).

**Evidence (PC, 24 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format, web build | clean |
| Unit, 43 files | 229 passed |
| Integration, all 48 files | 557 passed. The new `apps/api/test/function-records.int.test.ts` (8 tests): not completed before the permission or before its day, nor with anyone unsaid ("2 are left"), nor with someone not on the team, nor by a chef; completed with hours given or the function's own length, the one who did not come without hours, those who worked told once, the team then closed to change (J13.22); a correction tells only whoever is newly confirmed; no attendance row is written; a student's own record with duty, hours, guests and who confirmed, nothing of the customer, another student's and an untaught student's refused (404), the principal reads anyone's, the paper likewise (J13.23); the register row of the day with its counts, its paper, refused to a chef, a student and a professor without the grant, a period the wrong way round 400, the other college's register empty (J13.24, J13.26); who did what, staff first, hours and duties, who was in charge, its paper, an empty period (J13.25); the stores see nothing while off, then the permitted function to come with its menu and none of the customer or the price, a student refused (J13.27); with Functions off, an empty record and 404 elsewhere |
| Browser, `e2e/functions.spec.ts`, laptop and phone | 8 passed: the new test completes a function (the button waits until each person is said, "Mark the rest as worked"), finds it in the register with its guests, downloads the register's paper, opens the report, and finds it in the student's My records; accessibility checks on the Complete tab, the register and My records. Also run and green: `my-records`, `stores` and `people` specs, whose screens gained a section |

A sample register was rendered and read by eye: landscape, twelve columns, long numbers wrapped, room to sign.

**Not checked:** on dev and on a real phone; the papers on a printed sheet; the Excel files opened in Excel (they are written by the library the catalogue export uses). The Word file of a student's sheets does not list functions.

**Review of 23d and 23e, round 1: FAIL, fixed.** No security or privacy hole. (1) The report of who did what had no limit of its own and would have dropped rows quietly in a very long period: it is refused above 1,000 completed functions, as the register is. (2) A record's paper for an id that is no one in the college answered 500 to a planner: now 404 for everyone. (3) A team could grow past what one closing can say: a team holds at most 150 people. (4) On a student's My records the Functions section vanished while loading, on an error or offline: it shows each state; the register and the report show the server's own words when it refuses a period, and say when a period ends before it starts. (5) Tests added for what the evidence claimed: a function with a change waiting is not completed; a chef reads their own record and no student's; a professor of the student's batch reads it and another student's not; a function issued twice and signed once shows version 2 and signed version 1 in the register.

**Review of 23d and 23e, round 2: PASS.** Left without a test of their own, as the reviewer noted: the refusal of a report over 1,000 functions and of a 151st person on a team (both would need that many rows).

## The check on live dev before the release (24 Dec 2026)

Asked by Kishan before he approves v0.9.0. Done on `praxis-dev.kodspot.app` (the build of `d144a64`, the commit v0.9.0 names), signed in as the check-only principal, professor and student, and a check-only Chef added for this through People with a one-time password (new password, passkey, the notice: its first sign-in works). Only synthetic data.

| Check | Result |
|---|---|
| Who may do what, through the API as each person, 108 checks | All as designed. With Functions off, nothing is made and no one sees it. A professor without "Plan functions", a student and a chef cannot make a function, search people, read the register or the report, permit or withdraw; a student and a chef read only a function they are on, and a student taken off no longer reads it (404). The principal's grant lets the professor plan and not permit |
| The customer | A student's and a chef's page, list and record carry no booking party, mobile, address, price, VIPs or planners' note. The kitchen duty reads what the menu needs without its cost; a Service duty does not |
| The workflow | Draft, team while a draft, sent, permitted; a new menu keeps the permission; a new time and more guests go back to the principal, and nothing is issued while a change waits; an unseen copy is not permitted (409) and a stale save is refused (409); refused, withdrawn, cancelled, copied; closing refused with a person unsaid, then completed with hours; a completed function is not changed |
| Notices in the inbox | The student: put on (provisional), confirmed, new time, withdrawn, taken off, work confirmed. The chef: put on, confirmed, menu changed, a note for the kitchen. The principal: a function waits, a permitted function has changed. The planner: permitted, not permitted (the reason stays on the function). A Service duty is not told of a menu change |
| Papers, read by eye | The prospectus version 2; version 1 marked REPLACED BY VERSION 2; a version marked ISSUED UNDER AN EARLIER PERMISSION; PERMISSION WITHDRAWN; NOT PERMITTED and CANCELLED in the period's prospectuses (4 pages); the register; the work at functions; a student's record of functions |
| Excel | The register's and the report's files open as workbooks with the right columns and rows (read as XML, not in Excel) |
| Screens, laptop and phone | Home tile, the Settings switch, the list, Register, Reports, Setup, a function's seven tabs, a withdrawn function, a completed one, "Functions to come" on Stores with what the menu needs, the student's and the chef's function page, My records, the inbox, a person's sheet. No page error and no failed request |
| One function through the screens only | A professor on a phone fills the form, finds the chef by name and puts them on, sends; sees no Permit button. The principal opens it from the inbox and permits. Version 1 issued and downloaded. Completing waits while one person is unsaid; "Mark the rest as worked"; completed. The register shows it; both Excel files and the period's prospectuses download |

**Found, none of it stops a release.** (1) A chef's first screen greets them with the professor's line ("Today's labs for your batches, and the records waiting for your review"); the Stores Manager has had the same line since v0.8.0. (2) Notices and updates write a date as 2026-12-27, the screens as 27-Dec-2026. (3) When putting someone on, the duty offered first is "In charge". (4) A function of today can be completed before its hour.

**Left on dev:** Functions on, six sample functions (their names end in `be6e`), the check-only professor allowed to plan, the check-only Chef.

**Not checked, and only Kishan can:** a push arriving on a real phone; a prospectus and a register on printed paper; the Excel files in Excel itself; the college's logo on a paper (this college has none).

## After the check on dev: three small fixes (v0.9.1, 24 Dec 2026)

Kishan left the choice to Claude. Fixed before the release, each small and with its test:

- A notice and an update write a function's day as the screens do ("24-May-2031", not "2031-05-24"). `apps/api/test/function-team.int.test.ts` asserts it.
- When putting someone on a team no duty is offered first ("Choose a duty"); "Put on" waits for one. "In charge" headed the list and was given by mistake on dev. `e2e/functions.spec.ts` has its test.
- A chef's and a stores manager's home says "What is yours to do shows here and in your inbox.", not the professor's line. `e2e/navigation.spec.ts` has the chef's test.

Left as designed: a function of today can be completed before its hour (J13.22 asks for its day; a rule by the hour would make the staff wait on a clock and the tests depend on the time of day; what was said can be corrected). Seen and left: on the PC the shared test college has more than 500 principals, so the push job for "a function waits" is over the worker's 500 limit and is dropped there; a real college has one or two, and a team holds at most 150.

| Check (PC) | Result |
|---|---|
| Type-check, lint, format | clean |
| Integration, all 48 files | 557 passed |
| Browser: `functions.spec.ts` on laptop and phone, and the two home-line tests | 10 and 2 passed |

**Review of the small fixes, round 1: FAIL, fixed.** (1) The day was written "24 May 2031" through Intl, not as the screens write it: it is now "24-May-2031", months spelled in the code as `apps/web/src/dates.ts` does. (2) The duty picker had no test: `e2e/functions.spec.ts` now has one ("Put on" waits until a duty is chosen).

**Review of the small fixes, round 2: PASS.** Noted by the reviewer: no test of its own for the stores manager's home line (the chef's and the professor's are tested; the three share one branch).
