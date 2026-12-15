# Phase 17 QA: setting up made plain, and the fixes from Kishan's walk-through

Kishan used prod's demo college on 15 Dec 2026 (laptop, iPhone, Android) and sent eleven screenshots: raw checker messages on forms, a bare "Semester" box, no way to correct academic items, no courses editor, a "Show archived" switch that seemed to do nothing, an import that refused blank cells without saying which, a student stuck on "This is not your attendance phone", and a person sheet that showed little. He asked for guides so a new principal or professor can set the college up, and decided: blank date of birth and URN allowed, the age asked once; no locks for students under 18 (after being told of the DPDP Act section 9 risk); courses changed by the principal only, after a fresh check; a phone change asked from the new phone and approved by staff.

## 17a: Plain error words; correct and remove academic items (PR #83)

**What changed.**
- Every check without a message of its own now speaks plainly ("Required.", "Use at most 20 characters.", "Enter a valid email address."): one message map in `packages/shared` (`plain-errors.ts`), used by the API and every importer.
- Programmes, batches, semesters' dates and subjects can be edited, and removed: a programme, batch or subject is archived (a programme once its batches are gone, with its subjects; a batch once its students are in another batch, closing its teachers' memberships); a semester's dates are deleted only while no practical belongs to them.
- Semester fields are dropdowns of the programme's own semesters (the server checks the range too); every setup field has a hint; Academic has "How the setup fits together".
- A batch's new course end needs a fresh check, cannot fall before its start year, and one that brings its students within the erasure warning needs an explicit yes. Changing a semester's dates refiles the batch's practicals by their day.
- Docs: SPEC J1.15, SECURITY field matrix, PLAN Phase 17.

**Tests run.** Unit: plain messages (2). Integration: academic (14). Browser: `academic.spec.ts` on phone and laptop, axe clean. CI green on the merged head.

**Review.** Round 1 FAIL (8 findings: course-end retention risk, practicals not refiled, missing tests, batch under an archived programme, a removed item's code, audit gaps, SECURITY matrix, year 0000 dates); round 2 FAIL (a practical moved out of one semester was not given to its neighbour); round 3 PASS.

## 17b: The principal edits the college's courses (PR #84)

**What changed.** A Courses tab in the Catalogue: add a main course or one below a main one, rename, move up or down the serving order, switch off, remove one the college added while unused. New permission `catalogue.courses` (the principal's); each change needs a fresh passkey or code check and is audited. A course Praxis starts with is switched off, never removed. Docs: SPEC J2.11, DATA_MODEL, SECURITY.

**Tests run.** Integration: courses (7, including the fresh check on all four routes and a course a dish uses). Browser: `courses.spec.ts` on phone and laptop. CI green on the merged head.

**Review.** Round 1 FAIL (no test for the fresh check or a dish's course; a delete racing a new dish gave 500); round 2 PASS.

## 17c: Blank URN and date of birth; the age asked once; minors' parent letter as a setting (PR #85)

**What changed.**
- Import and Add a person take a student with an empty URN (a warning) or date of birth. Such a student answers once at first sign-in: their date (kept only while under 18) or "I am 18 or over" (`users.age_confirmed_at`; everyone already here backfilled). A principal giving the date answers it too.
- The import report names the column of every problem, counts each kind, lists the rows to fix first and keeps the rows already here behind a button.
- `privacy.minor_parent_letter` (ADR-0029): off by default, as Kishan decided; on, J1.8 as before. Turning it on removes, that night, a minor's own photo without a parent's letter, and the Settings card says so. Fresh check, audited.
- The "Added" note in Add a person scrolls into view.
- Docs: ADR-0029, SPEC J1.1, J1.3, J1.8, DATA_MODEL (column and PII row), PRIVACY.

**Tests run.** Integration: people (36), minors and the age question (6), and the letter-rule tests in people, pictures and sharing now switch the setting on (assertions unchanged); full suite 473 green. Browser: `people.spec.ts` (10), `age.spec.ts` on phone and laptop.

**Changed assertions, and why.** The import report test (new wording; a blank date of birth is now a warning; counts follow) and the add test (a student without date of birth or URN is now accepted): Kishan's decision of 15 Dec 2026.

**Review.** Round 1 FAIL (the PII row, the photo loss not said, no test for the principal's date); round 2 PASS.

## 17d: A new attendance phone; URN wherever staff see a student; the person sheet (PR #86)

**What changed.**
- From a new phone a student taps "Ask to use this phone". The principal and the professors of the student's batch get an inbox entry and a push; neither names the student (staff inboxes outlive an erasure), and it opens Phone requests, which names them from a live lookup. Any one of them approves (the old phone released, the asking one set up, in one step) or declines with an optional reason; the student is told either way. A link on People shows how many wait. Migration `device_change_requests`; push jobs may now carry chosen inbox entries.
- A release from the person's sheet, or a phone set up after one, closes an open request and its staff notices; a double tap answers 409, not 500.
- An erasure removes the person's requests and the staff notices of them; the demo refresh clears them; the data bundle lists them (the thumbprint, never the key).
- The person sheet shows who they are at a glance: picture, role, state, URN, batch, email; the profile as a tidy list with the phone number to call. The people list shows URN and batch first; the live practical view shows each student's URN (reviews, the attendance roster and the journal already did).
- Docs: SPEC J6.4, DATA_MODEL (table, PII row, notification types), SECURITY.

**Tests run.** Integration: phone requests (5: who hears and who may answer, approval binds the asking phone, decline keeps the old one, a release then set-up closes the request, a phone of another student refused), and the no-trace erasure test now includes a phone request. Browser: `phones.spec.ts` (old phone, new phone asks, principal approves from the inbox, new phone scans, old one cannot). CI green on the merged head.

**Review.** Round 1 FAIL (requests and their notices not erased; the student named in staff inboxes; a release or set-up left a request open; a double tap gave 500); round 2 PASS.

## 17e: A getting-started guide; dish codes; the archived view (PR #87)

**What changed.**
- The principal's home lists the college's setup in order, each step ticked from what exists and one tap from its screen; a professor's home explains how a practical runs. Hideable; staff only.
- A dish or activity added without a code takes the next free one of its course (SOU-03).
- "Show only archived" shows just the archived items, says what archiving means, and has its own empty state.
- An empty dish pax in the planner says "As the practical".

**Tests run.** Unit: the setup steps ticked from what a college has, and gone when all are (3). Integration: the push worker sends chosen inbox entries only, each to its own person. Browser: `guide.spec.ts` (the professor's guide and hiding it; a dish without a code; the archived view). Docs: SPEC J1.16, J2.12.

**Review.** Round 1 FAIL (an edited dish with its code cleared took a new one; this report's 17d section and the guide's tests and criterion); round 2 after the fixes.

## Release

v0.4.0 (tag on `d296c6f`) went to prod on 15 Dec 2026 with Kishan's approval in GitHub: an incremental backup, the migrations (`age_confirmed`, `device_change_requests`) and the syncs (the new `catalogue.courses` permission reached every principal), then the image dev ran (`sha256:d760da1d…`). Every service healthy; `/readyz` 200 on praxis-demo and praxis-kle.

## For Kishan to check

1. On the demo college after the next release: add a programme, a batch, a semester and a subject with the hints; correct one; remove one.
2. Catalogue › Courses: add, move and switch off a course (your passkey or code is asked each time).
3. Export People, add two rows with an empty date of birth and URN, import them; sign in as one of them and answer the age question.
4. Sign in as the demo student on a second phone, tap "Ask to use this phone", approve it from your inbox, scan from the new phone.
5. Decide with the college whether to turn on "Ask for a parent's letter before optional features" (Settings › Students under 18).
