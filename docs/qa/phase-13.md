# Phase 13 report: hardening

Phase 13 lands in slices, one pull request each. This file grows with each slice; the phase is done when every deliverable in PLAN.md is here with its evidence, and the reviewer has passed the whole diff since Phase 0.

## 13a: password reset by email, and the change notices

5 Dec 2026. Branch `phase-13a-reset-and-notices`. Synthetic data only.

### Result

The sign-in page has "Forgot your password?". A person types their email and gets a link that works once, for 1 hour; it opens a page where they choose a new password, and every session of theirs ends. The answer is the same whether or not the address has an account. Only an active account gets a link, at most 3 an hour. Whenever a password changes (by the person, by a reset, or by the principal's one-time password) or a passkey is added, the person gets an email saying when, and what to do if it was not them. Each of these is audited.

The token is never stored or queued in a usable form: the database keeps its SHA-256 (Better Auth's `storeIdentifier` option), and the email job carries it sealed with AES-256-GCM under `DATA_ENCRYPTION_KEY`, bound to its email. It travels in the URL fragment (`/reset#<token>`), like the invite link, and the page wipes it from the address bar.

| J1.10 criterion (SPEC.md, added in this slice) | Evidence |
|---|---|
| A person who forgot their password asks for a link and sets a new one; every session ends | API: request, email queued, reset with the token, the old session answers 401, the old password fails and the new one works, the token works once. Browser (phone, laptop): the whole journey through Mailpit, the link refused the second time |
| The same answer whether or not the address has an account | API: same status and body for an unknown and a known address; nothing queued for the unknown one. The email is queued after the answer, so the time does not tell either |
| Emailed when the password changes or a passkey is added | API: a change and a reset each queue `password_changed`; the principal's one-time password does for an active person. Worker: the three templates, with the time in IST and what to do. Browser: the change email after a reset, the passkey email after a professor adds one |
| Only an active account gets a link; at most 3 an hour | API: none for a blocked or an invited person; 4 requests give 3 emails (counted under a lock per person) |
| The token is never stored or queued in a usable form | API: the verification row does not contain it; the job holds only a sealed copy. Worker: a token sealed for another email does not open |
| A link works only at its own college | API: a token from college A is refused at college B |
| Turnstile on both | API: the reset request without a widget token is refused, with one it passes; the bootstrap gives the page the site key outside the PC |

### Found and fixed on the way

- **The sign-in page sent no Turnstile token.** The server has checked it outside the PC since Phase 0, but the page never showed the widget, so sign-in would have failed on dev and prod. The page now shows the widget wherever the bootstrap carries a site key, and both sign-in and the reset request send its token. Proved against the real widget only on dev (Phase 0B).
- **A reset would have crashed with a 500.** Better Auth hands our account hook a row count on the reset path, not the account. The hook now ignores that, and the reset goes through the library's `onPasswordReset` instead. Caught by the new integration test before it ever ran for real.
- **The 3-an-hour cap raced.** Four requests at once got four emails; it is now counted under a lock per person, as the Phase 12 gate is.
- **The worker could not open what the API sealed** outside the PC if only the API had `DATA_ENCRYPTION_KEY`: the worker now refuses to start without it (unit test).

### Evidence

`pnpm test:all` on 5 Dec 2026, before review:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            80 tests
PASS  Integration    248 tests
PASS  Browser         69 tests (phone, laptop, offline, performance)
```

Then the audit entries were added (`pnpm test:int` on the auth and people suites: 62 passed) and the reset screens' words moved to their own file (`e2e/reset.spec.ts` again: 4 passed).

First-load JavaScript: 170.0 KB compressed (budget 170 KB; main was 168.9 KB). The sign-in page now carries the Turnstile hook and the "Forgot your password?" link; the reset screens and their words load as their own chunk. The budget has no room left: the performance slice of this phase looks for savings before anything else is added to the first load.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 2. A reset link sent to an old address kept working for up to an hour after the principal changed the email (the library ties a token to the person, not the address): an email change, a one-time password, a block and a deletion now end the person's unused reset links, with failing-first tests for each. The sealed token in the job payload was not documented: DATA_MODEL (the rule and a retention row), ADR-0014 (amended) and ARCHITECTURE now say so |
| 2 | PASS | None. The fix holds: the delete stays inside the college (row-level security), and no other route changes an email |

After the fixes, `pnpm test:int`: 251 passed; unit, type-check, lint and format pass. In the local browser run, 67 passed and 2 failed in a slow run: `sessions.spec` passed when run again; `offline-records.spec` fails on main as well, for a cause outside this slice (below). CI, from a fresh database, is green.

### Found, not part of this slice

- **The phone's copy of the catalogue is cut at 2,000 ingredients, without saying so.** The record screen keeps the college's active ingredients for offline use from `GET /api/catalogue/ingredients`, which stops at 2,000 by name. The local demo college has 2,488 from many test runs, so an ingredient added late in the alphabet is missing on the phone and gets no unit. A real college is unlikely to reach 2,000, but the cut is silent. Fixed in 13b, below.

### What this slice did not check

- The real Turnstile widget, and a real reset email to a real inbox: dev (Phase 0B).
- `passkey.added` in the audit log: no integration test can register a passkey without a browser; the email it sends is proved in the browser test.
- The reset flow on WebKit: the browser tests run it on the phone and laptop projects (Chromium).

## 13b: no list cut off without a word

5 Dec 2026. Branch `phase-13b-no-silent-caps`. Synthetic data only.

### Result

Three lists stopped at 2,000 rows and said nothing: the college's ingredients and dishes (the phone keeps the whole active list of each for offline work) and the people list. With more than 2,000, the rest were simply missing: an ingredient added late in the alphabet could not be picked offline and got no unit, and a principal filtering the people list by role could miss students, because the role filter ran after the cut. Found when the local demo college, after many test runs, reached 2,488 ingredients and 3,565 people, and the offline browser test failed on main.

The ingredients and dishes now come in full: the phone needs the whole active catalogue offline, it holds no personal data, and the college's own staff write it, so it stays a few thousand rows at most (the code says where to add paging if one outgrows that).

The people list keeps a cap, because SECURITY.md promises that staff lists of student data are capped against bulk reading. It is 200 by name, and the answer now says when there are more (`capped`). The role filter runs in the query, before the cap. The screen searches the server by name, email or URN, so it reaches everyone, and says "Showing the first 200 by name. Search by name, email or URN to find anyone else." (or, for a search with more than 200 matches, "Type more"). The academic screen's teacher picker asks only for professors and the principal.

Every other list in the API pages with a cursor, reports `capped`, or is a person's own short list: a student's latest 50 journal exports, whose files expire after 30 days.

| What | Evidence |
|---|---|
| Every active ingredient and dish past 2,000 | API: 2,002 of each in a fresh college, and the one that sorts last is there (failed at 2,000 before the fix). Browser: the offline record test passes against the demo college's 2,488 ingredients |
| The people list is capped at 200 and says so; the role filter and the search reach past it | API: with 2,003 people, 200 listed and `capped`; `?role=student` finds the one student, who sorts after 2,001 others (the first version of the test failed at 2,000 before the fix); `?q=` with their email finds them; several roles at once, as the teacher picker asks. Browser: the people and removal tests search the server; a 150-character search answers "No one matches"; a person edited out of a search keeps their sheet and its notice |

### Evidence

`pnpm test:all` on 5 Dec 2026, after review round 2:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            80 tests
PASS  Integration    253 tests
PASS  Browser         71 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 170.0 KB compressed (budget 170 KB), unchanged: the people screen loads as its own chunk.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. Returning every person broke a written control: SECURITY.md says staff lists of student data are capped and paged against bulk reading. The people list is capped again (200, with `capped`), the role filter moved into the query before the cap, the screen searches the server, and the teacher picker asks only for professors and the principal. The client-side 200-row helper went. Also noted: the journal exports list stops at a student's latest 50 without saying so; the line above now says what it is |
| 2 | FAIL | 2, and a note. A search longer than the API's 100 characters was refused and the screen stuck on the error: the search is cut to 100 (and the field takes no more). The teacher picker, capped at 200 staff, said nothing past that: it now says so (a `shortcut:` note: add a search when a college gets near 200 staff). Note: a person found by search and edited out of it (say, a new email) lost their open sheet and its "Saved." notice: the sheet keeps the last copy seen. A browser test covers both the long search and the edit, failing before each fix |
| 3 | PASS | None. Noted for later: the person audit lists the fields sent, so a second save from an open sheet after an email change lists `email` though it did not change (no fresh check is asked and no links end: the server compares with its own row) |

### What this slice did not check

- How a phone feels with a catalogue of several thousand items, or a college of several thousand people: no real phone yet (Phase 0B), and the load test comes later in this phase.

## 13c: rights requests

5 Dec 2026. Branch `phase-13c-rights-requests`. Synthetic data only.

### Result

Anyone can now ask, on their privacy screen, to see, correct or erase the data Praxis keeps about them, or raise a complaint, and follow it there: its status, the date it must be answered by (90 days, Rule 14(3)), and the answer. The principal finds every request on a new "Rights requests" screen, open ones first by date, handles and answers each with a written resolution, and can raise one for a person (for a parent, say). The principal is told in their inbox when a request comes in, and warned at 60 days and again at 80; the person is told when theirs moves. Inbox entries and the audit log hold ids and statuses, never the person's name or words.

An answered request is kept a year as the record that it was answered, also if the person is erased meanwhile, then the nightly job deletes it.

Not yet: the access bundle (13d, next). Until then the principal answers an access request by hand. Correction is done on the people screen and erasure with the delete flow (Phase 12), as PRIVACY.md section 6 says. The grievance contact is the principal until the lawyer names one (PRIVACY.md question 8).

| PRIVACY.md section 6 | Evidence |
|---|---|
| Anyone raises a request: access, correction, erasure or grievance | API: a student raises one and sees it with its date 90 days out; too short is refused. Browser (phone, laptop): from the privacy screen |
| The principal raises one on a person's behalf | API: the person sees it, marked as raised for them; a student cannot raise for someone else (403). Browser: the principal finds the student by search and raises one |
| Status, due date, handler, resolution | API: open, in progress, resolved; closing needs a resolution; a closed request cannot move again (409); the status history; the person reads the answer. Browser: the principal handles and answers, the student reads it |
| The principal is warned at 60 and 80 days | API, with the clock moved: nothing at 59 days, one warning at 61, none the same night again, one at 81, none again |
| Kept a year after the answer | API: kept at 364 days after closing, gone at 366; kept after the person is erased, and the erased person is told nothing |
| Only the principal answers; each person sees their own; never across colleges | API: a professor and a student refused (403); a professor sees none; another college's principal neither sees nor answers it (404), nor raises one for someone outside their college (404) |
| Audit without personal data | API: raised and each status change audited with ids and statuses; the person's words and the answer are not in it; the inbox entries carry neither their name nor their words |

The first-load JavaScript went over its budget with the new menu entry (170.2 KB); the security screen's words moved to that screen's own file, which brought it to 169.8 KB.

### Evidence

`pnpm test:all` on 5 Dec 2026, after review round 1:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            80 tests
PASS  Integration    262 tests
PASS  Browser         73 tests (phone, laptop, offline, performance)
```

After round 2, `pnpm test:int`: 263 passed; the browser layer on CI.

The migration applies, rolls back and applies again. First-load JavaScript: 169.8 KB compressed (budget 170 KB).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 6, each with a failing test first where it can have one. (1) An erased person's words stayed readable in their requests, against PRIVACY.md section 7: erasure now replaces them with "Erased with the person." (the kind, dates and status stay as the record); an erased person's unanswered request goes 90 days and a year after it was raised; section 7 says so. (2) The ids, the kind and the status had no PII class: DATA_MODEL has the row. (3) The warnings ran last in the night, so a failure earlier (a file it could not remove) stopped them every night: they run first. (4) The principal's inbox entries went to anyone holding the permission through a role, even one that had ended: they now follow the API's own rule (a live role or an allow grant, no deny grant). (5) The privacy screen took one's own requests out of the college's capped list, and the person picker said nothing when capped or when the search failed: the list has a `mine` filter and says when it is capped; the picker shows both. (6) `updated_at` had no trigger: added in the migration (not yet merged or run anywhere shared) |
| 2 | FAIL | 1. The new clean-up of an erased person's requests also took answered ones 455 days after they were raised, so a request answered late lost its year after the answer: it now takes only requests never answered (a failing test first: answered on day 300, still there at day 456) |
| 3 | PASS | None |

**Found by CI, fixed before merge: the app could fail to install for a class on one IP.** On CI the offline browser test failed twice: the service worker never became ready. Its trace showed one build file refused with 429. The API's rate limit (300 a minute per IP when signed out) counted the app's own page and files, and a service worker fetches every one of them as it installs. This slice's new screens added files and pushed CI's single IP over the limit. At a college, a class opening the app together behind one public IP on its first day would hit the same wall, and their phones would not work offline. The page and its build files (the web route, which never reaches the database) are no longer counted, and a signed-out address gets 1,200 API calls a minute instead of 300; a session keeps 300, and signing in keeps its own limits. A failing integration test came first, and the reviewer widened it from the build files alone to the whole first visit: 60 phones on one address each open the app and install it, all answered; past 1,200 the API still says 429.

Rate-limit review round 2: the code passed; SECURITY.md listed the college's manifest among the files without a limit, though its own route (branding) keeps the limit. Corrected.

After this fix, `pnpm test:all`: type-check, lint, format, 80 unit and 264 integration passed; in the browser, 72 passed and one (`two-phones.spec.ts` on the laptop) stalled at its sign-in page in a slow run; it passed on both projects when run again (12 s each), and nothing in the fix can refuse more requests than before.

### What this slice did not check

- The access bundle itself (13d).
- Push for the new inbox entries: like the other inbox entries apart from announcements, they are not pushed.

## 13d: the access bundle

5 Dec 2026. Branch `phase-13d-access-bundle`. Synthetic data only.

### Result

An access request is now answered with the person's data. On the request, the principal taps "Make the data bundle" (a data export, so a passkey or code check from the last 10 minutes is needed, as SECURITY.md has always said). The worker gathers it into a zip: `data.json` with what Praxis keeps about the person, and their files. The person is told in their inbox and downloads it from their privacy screen for 7 days; the principal can download it too. Each download is audited. After 7 days the nightly job removes the file and the request says it expired; a new one can be made.

What is in it: their profile, roles and batches; their records with ingredients and the signed-off marks; attendance; consent entries; shares; journal exports; their inbox; their rights requests; where they signed in (time, browser, address, never the token); the emails sent to them; and the files: dish photos, journal PDFs, selfies still kept, parent-letter scans. What is not: sign-in secrets, the audit log, a professor's unsigned drafts, anyone else's data.

Erasing the person takes the bundle with their other files. `fflate` 0.8.3 (MIT, already in the lockfile through another package, no build step) makes the zip; it is pinned in the worker, and in the API's tests to read the zip back.

| PRIVACY.md section 6: access | Evidence |
|---|---|
| Access produces a bundle: JSON and the person's PDFs and photos | API: the zip holds `data.json` and the student's dish photo; the JSON has their name and URN, their record with its ingredient and the professor's signed-off feedback, their consent. Browser (phone, laptop): the principal makes it, the student downloads `praxis-my-data.zip` |
| Their own data only, no secrets | API: another student's name, URN and email are nowhere in it; neither the student's password, nor their session token, nor any field named like a secret |
| Behind a short-lived link | API: the person and the principal download it (private, not cached); another student and a professor get 404; after 7 days the file is gone, the request says expired, the download is refused, and a new one can be made |
| A data export needs a fresh check (SECURITY.md section 2) | API: a principal whose check is 11 minutes old is refused with `recent_check_required` |
| Exports audited | API: made, and each download, in the audit log |
| One at a time, for an access request only | API: a grievance is refused (`not_access`); a second while one is being made is refused (`bundle_exists`) |
| Gone with the person | API: erasing the person deletes the bundle's file row; the request says expired |

### Found on the way, fixed here

- **The college's day was the server's UTC day.** A full test run that started just after midnight in India failed: a parent letter dated that day was refused as "in the future", because the server took "today" from UTC, which is still the day before until 05:30 in India. The same mistake dated batch changes (SQL's `current_date`) and decided who is under 18. Everything now takes the college's own day from its time zone (`collegeToday`). A failing test came first: with the clock at 00:10 in India, a student added to a batch joins on that day, and a parent letter of that day is accepted.
- **The browser tests ran the browser out of resources.** In a long run one test or another failed at random (`net::ERR_INSUFFICIENT_RESOURCES` in the browser's log): each test that played two phones opened browser contexts and never closed them. Every spec now takes `test` from `e2e/support.ts`, whose automatic fixture closes the contexts a test opened. No assertion changed.

### Evidence

`pnpm test:all` on 6 Dec 2026, after review round 1:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            80 tests
PASS  Integration    273 tests
PASS  Browser         75 tests (phone, laptop, offline, performance)
```

After round 2, `e2e/rights.spec.ts` again (4 passed); the rest on CI.

The migration applies, rolls back and applies again. First-load JavaScript: 169.8 KB compressed (budget 170 KB).

### What this slice did not check

- A bundle on S3 (Phase 0B): on the PC the files are on disk; the code reads and writes them through the same storage interface.
- A person with hundreds of photos: the zip is made in memory (a `shortcut:` note says to stream it if a person's files outgrow tens of MB).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 5, each with a failing test first. (1) The bundle carried the rating and marks even where the college hides them from students (J7.3, J7.4): it now follows the same settings as the student's own review, and whether the right of access overrides them is PRIVACY.md question 12, for Kishan and the lawyer. (2) It said "everything" but left out stored personal data: earlier text kept after a conflict or return, ingredient requests, the bound attendance phone, push sign-ups, passkey names, permission grants, showcase picks; all are in it now (no secret column), and the file names what is left out and why. (3) No PII rows for the bundle file or the new columns: added. (4) A job lost on its last try left the request "being made" for ever, refusing a new one and polling without end: after half an hour it may be asked again, and the night marks it failed. (5) The principal downloaded someone else's bundle without a fresh check: now needed (the person's own needs none); the screen's link fetches through the re-check sheet |
| 2 | FAIL | 1, and two notes. The principal's download released the file's address at once after the click; Safari and every iOS browser can start the download later and fail: it now waits 10 seconds, as the share screen does. No browser test can show this (all projects are Chromium); proved on a real iPhone with Phase 0B. A 401 on that download now shows the sign-in screen, as for any other call. Notes, for Kishan: a staff member's own bundle does not list what they did as staff (PRIVACY.md question 13); and while a lost bundle job waits for the night to mark it failed, the principal's sheet keeps saying it is being made (the API takes a new request after half an hour) |
| 3 | PASS | None |

## 13e: the audit view and the nightly chain check

6 Dec 2026. Branch `phase-13e-audit-view`. Synthetic data only.

### Result

The principal now reads the audit log, from Settings: every change in the college, newest first, filtered by the start of an action's name ("person." for every change to people), a page at a time, with each entry's ids and field names under "Details". Nothing there can be edited. "Check that no entry was altered" reads the whole chain, hashes each entry again with the database's own function, and says either that all entries are as written or which entry is not.

Every night, before retention, the worker runs the same check for every college and logs a break as an error, ids only, for the operator's alerts (the alerts themselves are wired on dev, with Phase 0B). The principal is not told by the night, as the one who changed an entry could be the principal.

New permission: `audit.read`, for the principal; `db:migrate` adds it to existing colleges' principal role.

| Deliverable (PLAN.md Phase 13) | Evidence |
|---|---|
| Audit view for the principal | API: newest first; by action, person and record; a page at a time; refused to a professor and a student (403); another college's principal sees none of it. Browser (phone, laptop): opened from Settings, filtered, details read, accessible |
| The nightly chain check | API: an intact chain checks clean, on demand and by the nightly function; an entry changed by the table's owner (past the append-only trigger, as only someone with the database's keys could) is found at its number, on demand and at night; the other college's chain still holds. Browser: the check runs against the local demo college's log, built up over every test run since Phase 0, and finds it intact |

### Evidence

`pnpm test:all` on 6 Dec 2026, before review:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            80 tests
PASS  Integration    275 tests
PASS  Browser         77 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 169.8 KB compressed (budget 170 KB): the audit screen loads as its own chunk, reached from Settings, not the menu.

### What this slice did not check

- The operator's alert on the logged break: alerts are wired on dev with Phase 0B (PLAN.md: "Alerts complete and tested by causing each one").
- A chain of millions of entries: the check reads the whole chain each time; at a college's size that is seconds at most.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 2, each with a failing test first. (1) The view showed entries' before and after as stored, and some keep free text (block and deletion reasons, return notes, feedback, correction reasons, captions) that may name someone, an erased person too: the API now shows ids, dates, numbers and short codes and "(text)" for any other text; whether new entries should stop storing free text at all is for Kishan (PRIVACY.md question 6). (2) The docs said the check finds a change by the table's owner; a careful owner could rewrite every hash after the change, or cut the newest entries: the nightly job now logs the chain's head, the limit is stated in SECURITY.md, and a keyed hash or an outside copy of the head is listed for Kishan. Also: the person filter is tested, and the chain check runs apart from retention, so a failure never skips a college's retention |
| 2 | PASS | None. Its note taken anyway: one lowercase word passed as a code, so a reason like a name in lowercase would have shown; the values of reason, note, feedback, caption and the like are now always "(text)" (a failing test first) |
| 3 | PASS | None. Its note taken: an announcement's `title` joins the list of keys always shown as "(text)", and a time of day ("09:30") now shows as itself |

## 13f: retention at course end, with its warnings

6 Dec 2026. Branch `phase-13f-retention-warnings`, on top of 13e (both wait for CI). Synthetic data only.

### Result

The nightly job now keeps the promise of PRIVACY.md section 7 for students: their records, photos, marks and attendance are kept until a year after the latest course end of their batches (the college's setting `retention.after_course_days`, 365), and then erased, through the same erasure as an account deletion. Before that they are told twice, in the inbox and by email: 30 days before, and again 48 hours before. The erasure comes no sooner than 30 days after the first warning and 48 hours after the second, so a student already past their date when this starts (or behind a mistyped course end) still gets 30 days. It waits while the student's own request for their data is unanswered, or its bundle is being made or still to be downloaded. A course end moved later starts the warnings over. Staff, and students in no batch, are not erased this way.

Also from the retention table: catalogue import runs, and ingredient requests settled (or open and used by no record) a year ago, are deleted each night.

| PRIVACY.md section 7 | Evidence |
|---|---|
| Kept until course end + 1 year, then erased after two warnings (30 days and 48 hours before) | API, nights run with the clock moved: nothing at 31 days; the first warning at 30 days, once, in the inbox with the date and by email; the second a day before; at the date, not yet (the second warning was a day ago); 48 hours after it, erased, with an audit entry and a status entry as the system's act, and a tombstone with no trace of the warnings |
| 30 days of notice, whatever the starting point | API: a student past their date gets the first warning; nothing a day or 20 days on; the second 28 days on; erased 30 days on, not sooner |
| Not while they are asking for their data | API: no erasure while their access request is open, nor once answered while its bundle is still to be downloaded; erased the night after the bundle's days end |
| The emails | Worker: the date is read when the email is sent and links to the privacy page; no email once the erasure is called off |
| A course end moved later | API: the warnings start over |
| Only students in a batch | API: a professor in the batch and a student in no batch are never warned or erased |
| Import runs and ingredient requests: a year | API: a year-old import run and settled or unused request go; a new request stays |

Found on the way: a night run with the clock moved also ends that clock's old sign-in sessions; the test makes its batches in the database rather than through the principal's session (the same lesson as Phase 12). And the full browser run once failed on the showcase screen with "color-contrast": not the colours, but the accessibility check running while a button came back from its busy state, fading in from half strength over 150 ms. The check now waits for fades and moves to finish; a test that slows the fade down failed before the change and passes after it.

### Evidence

`pnpm test:all` on 6 Dec 2026, before review: type-check, format, 80 unit, 282 integration and 77 browser tests passed; lint failed on one test helper (a function to move up a scope), fixed at once, and lint and the retention suite (5 passed) were run again. The migration applies, rolls back and applies again.

After review round 1, `pnpm test:all` on 6 Dec 2026: type-check, lint, format, 80 unit and 285 integration tests passed; in the browser, 78 passed and 1 failed: the catalogue spec on the laptop, where axe's own helper page closed under it ("Target page, context or browser has been closed", the machine short of resources, as in the earlier ERR_INSUFFICIENT_RESOURCES run). That spec then passed 4 times out of 4. The retention suite (6) passed again once its bundle case was added; type-check, lint and format again clean.

### What this slice did not check

- Real emails to a real inbox (Phase 0B), and the wording of the warning, which the lawyer may want to see with the privacy notice.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 5, each with a failing test first. (1) The erasure went ahead while the student's own request for their data was open, though the warning tells them to ask: it now waits while such a request is unanswered or its bundle is being made or still to be downloaded (Rule 8(2)). (2) A first warning given late (a mistyped course end, a lowered setting, a worker that was down) left about 3 days' notice: the erasure now comes no sooner than 30 days after the first warning, and the second warning 48 hours before it. (3) DATA_MODEL lacked the two email templates and the setting: added. (4) The tombstone kept the warning stage and time: cleared on erasure. (5) The emails' send-time date and their call-off, and the audit and status entries, had no test: added. For Kishan: an email that fails for good still counts as a warning given (the inbox entry stands); and in production the second warning can state a date a day later than the first, never sooner |
| 2 | PASS | All five fixed, nothing new. For Kishan: an access request the principal never answers holds the erasure for as long as it stays open; the 60- and 80-day rights warnings to the principal make it visible |

## 13g: the accessibility pass on every screen and state

6 Dec 2026. Branch `phase-13g-accessibility-pass`, on top of 13f (13e, 13f and this wait for CI). Synthetic data only.

### Result

axe (WCAG 2.2 AA; serious and critical findings fail the test) now runs on every address of the app for each role (principal, professor, student):

- as it opens, or as it refuses that role, on phone and laptop;
- while it loads, and when the server fails, on the phone (the states are the same components on both layouts, and the laptop's layout is covered as it opens);
- offline, on the production build with the service worker;
- and the four signed-out screens.

That is 21 addresses (with a made-up id for the five that take one, so their "not found" state) for 3 roles in 4 states, on top of the screens the journey tests already check.

### Found and fixed

- **No h1 outside the app shell.** Sign-in and its code step, choosing a password, the step-up check, the privacy notice, forgot and reset, welcome and account security titled themselves with an h2, so a screen reader user jumping to the page's heading found none. Each now has one h1, at the same size. Account security's parts moved from h3 to h2, so no level is skipped.
- **A refused or missing screen lost its title.** The catalogue, the import and sessions when refused, and one announcement when refused, missing, failing or loading, showed only the state, with no h1. They keep their title above it, as every other screen does.
- **The phone's tab bar ran off the screen.** A principal has eleven places (twelve on dev). The bar squeezed them all in at 31 px each: below the 44 px the design system asks for, and Privacy, Security and Design were past the edge, out of reach. The bar now holds five at most; past five, the fifth is "More", a sheet with the rest. The entries are in order of importance for the role, on the laptop's rail too, so a professor's Reviews and a student's Attendance and Journal stay in the bar. "More" is the browser's own modal dialog (focus held inside, Escape closes it, the page behind inert, checked by axe while open): the app's sheet would have added its dialog library, 22 KB, to the first load. The test came first and failed at 31 px.

Found in the tests, fixed there:

- The accessibility check could measure a button mid-fade; it now waits for fades and moves to end (found in 13f).
- A page with a DevTools session of its own (the virtual passkey) ignores Playwright's offline switch on its later visits: the offline sweep opens a new page of the same phone.
- Playwright's clock jumps in one go, but each retry is set only once the one before has failed: the error and offline sweeps move it in steps until the screen settles.
- The catalogue journey failed twice in full runs on the laptop, at its accessibility check with the dish sheet open: once with axe's own helper page closed, once timed out at 90 s. The local test colleges keep everything every run has made (1,512 dishes and about 3,300 ingredients by now, all synthetic), and axe copied every node's result into a second page. It now runs in the page and keeps only the violations in full: that check went from 18 to 12 seconds, and a planted low-contrast line is still caught in either mode. A real college's catalogue is far smaller (13b). The local colleges still grow with each run; clearing them would delete data, so it waits for Kishan.
- The rights journey opened "Rights requests" from the tab bar; on a phone it is under "More" now, through a helper that opens a place either way (a locator change, no assertion touched).

### Evidence

`pnpm test:all` on 6 Dec 2026: type-check, lint, format, 80 unit, 285 integration and 97 browser tests passed (7 skipped: the phone-only sweeps on the laptop). The run before the axe change had 1 failure, the catalogue check above. Each finding's test failed before its fix: the tab bar at 31 px; the sweeps at the first screen without an h1 (account security, then the import, then one missing announcement). After the switch to the browser's dialog: type-check, lint, the tab bar test, the principal's sweep and the rights journeys passed again.

First-load JavaScript: 170.8 KB compressed (budget 170 KB). 13f measured 170.2 KB the same way (gzip level 9 of the scripts index.html loads), so this slice adds 0.6 KB: the tab bar's logic, two icons, the titles. The budget was already full after 13a; the savings belong to the performance slice of this phase, which also has to make Lighthouse CI enforce it (CI does not measure it yet).

After review round 1: `pnpm test:all` with the full WCAG 2.2 AA rule set back, target size included: type-check, lint, format, 80 unit, 285 integration and 99 browser tests passed (7 skipped, the phone-only sweeps on the laptop). Target size found nothing on any screen.

### What this slice did not check

- A person with a screen reader (TalkBack, VoiceOver) and a keyboard-only walk through the twelve journeys: axe finds what a machine can. Worth one sitting before launch (Phase 14).
- Screens full of real-shaped data (long names, many photos, long lists): the sweep signs in a fresh synthetic person, so most lists are empty and the made-up ids are "not found". The journey tests cover the filled screens they visit.
- WebKit (Safari on iOS): every project is Chromium.
- Every screen in dark mode and in the other two directions: the design preview checks those six on its sample screens; the sweep runs the college's own direction in light mode.
- For Kishan: the order chosen for each role's tab bar on a phone. Principal: Today, Sessions, Inbox, People, More. Professor: Today, Reviews, Sessions, Inbox, More. Student: Today, Attendance, Journal, Inbox, More (Privacy and Security). Any order is one line to change.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1, with a failing test first. The check's new options call came after its tag list and replaced it, so axe ran its default rules: WCAG 2.2 target size (which axe runs only when asked by tag) went unchecked on every screen, and best-practice rules came in. The options now come first and the check pins its rule set; two crowded 16 px buttons must be reported as target size (the test failed before, passes now). With target size back, the full run found no screen with a target too small. Also: a tap on the "More" sheet's own edge closed it (its padding is now inside, test first), and focus going back to "More" after Escape is asserted |

| 2 | PASS | The fix and both smaller points checked; nothing new |

## 13h: the performance budget

6 Dec 2026. Branch `phase-13h-performance-budget`, on top of 13g (13e to 13h wait for CI). Synthetic data only.

### Result

The three budgets of DESIGN_SYSTEM.md section 8 are now tests on the production build, in every run (ADR-0022):

| Budget | Before | Now |
|---|---|---|
| First-load script, gzip level 9: 170 KB or less | 170.8 KB after 13g, measured by hand | 155.9 KB, a test |
| Sign-in page's largest paint on a slow 4G phone (150 ms round trips, 1.6 Mbit/s, CPU four times slower): under 2.5 s | Never measured; 4.0 to 4.2 s when first measured | 1.83 to 1.88 s over three runs, a test |
| The editor's answer with 60 lines on a slowed CPU: under 200 ms | A test since Phase 5 | Unchanged |

What changed:

- **The server sends compressed files.** Every build file went out uncompressed: 532 KB of script on the wire for the sign-in page. The build now writes a brotli and a gzip copy beside each text file, and the server sends the one the browser takes: about 140 KB. Cloudflare compresses at its edge in production, but the origin never did, through the tunnel or in tests. Only static build files are compressed ahead, never the page or an API answer, so the compression side channels have nothing secret to read.
- **The auth library loads after the page.** Better Auth's client, with passkeys, was in the first load for every screen. It now loads at the page's `load` event, before anyone can tap "Sign in"; every sign-in, step-up, password, passkey and sign-out path goes through one `auth()`. 15 KB off the first load.

Found on the way: the paint test's first visit after the build server starts is slow while the server warms up (4.2 s, once 11.7 s, on this PC); a student's server is long warm. The test warms it from another browser profile first, so its own visit still comes with nothing cached.

### Evidence

`pnpm test:all` on 6 Dec 2026: type-check, lint, format, 81 unit, 286 integration and 101 browser tests passed (7 skipped, the phone-only sweeps on the laptop), the three budget tests among them. Tests first: the server's compressed copies (integration: brotli, gzip and plain as the browser asks, the cache header and the path checks kept) failed before `preCompressed`; the build step's copies have a unit test; the paint test failed at 4.0 to 4.2 s before. The sign-in, passkey, step-up and reset journeys passed on the phone after the auth library moved.

### What this slice did not check

- Real phones on a real 4G network (Phase 0B): DevTools throttling stands in.
- A passkey sign-in on Safari on an iPhone now that the library loads after the page. Better Auth asks the server before it calls WebAuthn, so nothing new waits between the tap and the prompt, but only Chromium was tried (Phase 0B, real phones).
- Lighthouse itself. The plan named Lighthouse CI; ADR-0022 says why these tests instead, and Kishan may still ask for it.
- The paint of other screens: only the sign-in page, the first one anyone sees, is measured.
- The other two directions' fonts (Pass, Glasshouse): the test runs the college's own direction.


### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | PASS | Nothing blocking. One gap closed after it: the size test could have passed with its preloads unmatched, or counted the page a missing script path gets; it now requires the preloads, counts every script tag and preload, and takes only answers of 200 that are scripts. For Phase 0B: a passkey tapped before the auth library arrives, on a slow network on an iPhone, may need a second tap |

## 13i: the ASVS Level 2 checklist, item by item

6 Dec 2026. Branch `phase-13i-asvs-checklist`, on top of 13h (13e to 13i wait for CI). Synthetic data only.

### Result

Every Level 1 and 2 requirement still marked partly met or planned (112 of 253) was checked against the code as it is now, chapter by chapter, by four read-only reviews, and their findings checked again here. Every test the checklist names as proof exists (107 names, checked by script). `docs/qa/asvs-l2.md` now reads:

| | Before (4 Dec) | Now |
|---|---|---|
| Met | 73 | 122 |
| Partly met | 60 | 44 |
| Planned | 52 | 12 |
| Not applicable | 68 | 75 |

"Met" still means built and proved by a test or a setting CI checks; a stale "planned for Phase 5" became what the code does today.

Proofs added in this slice, each a new test:

- A scan signed by another key, or over another code, is refused and marks no one (V11.6.1). The device signature had no test.
- A college app name with markup comes out escaped in its page (V1.1.2). The icon holds only initials and a colour a CHECK limits to `#rrggbb`, so no markup can reach it.
- Names with full stops, brackets and other pattern characters are taken out of AI text as written (V1.2.9).
- A student's Typst-like text prints as written in the journal, never as markup (V1.3.5, V1.3.7).
- A photo over 6 MB is refused, asked for or sent (V5.2.1).
- An API answer carries `no-store` (V14.2.2).
- Fields a route does not declare are dropped, `__proto__` is refused, and a parameter given twice is refused (V15.3.3, V15.3.6, V15.3.7).

Fixed: the password breach check no longer follows a redirect (V15.3.2).

SECURITY.md corrected where it said more than the code does: no OpenAPI file is generated; uploads are JPEG only, to the API's own signed address for 15 minutes (a table per upload now, V5.1.1), with no parent-letter scans; the CSP lists no storage host; the logs do not carry user and college ids yet; CI has no separate dependency audit, ZAP is not in CI yet, and no update bot is set up; database traffic inside the VM is not encrypted. Added: every key and algorithm (section 11, V11.1.2) and the time to fix a known weakness (critical 48 hours, high 14 days, V15.1.1). RUNBOOK section 8: secrets are made with `openssl rand -base64 32`, and rotating `AUTH_SECRET` makes authenticator secrets unreadable, which it did not say.

### Found, for the next slices

| Slice | What | ASVS |
|---|---|---|
| 13j, sign-in hardening | An authenticator code can be used again within its 90 seconds; an unused one-time password never expires; a passkey check leaves the earlier session valid; `AUTH_SECRET` cannot be rotated without losing authenticator secrets (the library takes old keys alongside new); backup codes are encrypted, not hashed, and about 60 bits | V6.5.1, V6.4.1, V7.2.4, V11.2.2, V6.5.2 |
| 13k, logs | Who and where on every line (user and college id, the client's address behind the tunnel), a named event per sign-in attempt, JSON lines from the worker; a statement time limit on the API's database pool | V16.2.1, V16.3.1, V15.3.4, V16.2.4, V16.4.1 |
| 13l, smaller fixes | The in-memory cache survives a change of person on a shared computer until each screen refetches; the journal export limit counts per sign-in, not per student; the API holds the push private key and the worker secrets it does not use; ids from the address bar go into API paths unchecked; the people search term (a name, email or URN) travels in the query string | V14.3.1, V2.4.1, V13.3.2, V1.2.2, V14.2.1 |
| 13m, sessions and proofs | A person ends one chosen session, after a fresh check; the principal ends someone's sessions without blocking them; a test that an operation failing part-way leaves nothing behind | V7.5.2, V7.4.5, V2.3.3 |
| 13n, documents | The log inventory (what is logged, where, for how long, who reads it; the storage half waits for Phase 0B); one table of which role reads and writes which fields, by status; a software bill of materials from Trivy in CI | V16.1.1, V8.1.2, V15.1.2 |
| Phase 0B | An OpenAPI file from the route contracts, which the ZAP API scan needs, and with it a document of each field's format | V2.1.1 |

### For Kishan

- MFA or a passkey for students too (V6.3.3, ASVS Level 2 asks for every user; the spec asks it of staff only).
- A way back for staff who lose their only factor, after checking who they are (V6.4.4): today only backup codes.
- Passkeys signed with RSA (about 112 bits): keep, or drop and lose some Windows Hello laptops (V11.2.3).
- Secrets in a root-only env file on the VM, or AWS SSM Parameter Store (V13.3.1); SSM is a service to add.
- Database traffic inside the VM: TLS to PostgreSQL, or a recorded exception (V12.3.1).
- The phone keeps a student's records and waiting photos unencrypted for offline work: accept and record it (V14.3.3).
- No antivirus scan of photos (V5.4.3), and no check of passwords against the college's and the product's own words (V6.1.2, V6.2.11).
- An update bot or a nightly scan run (V15.2.1): both need CI, which GitHub refuses over billing.

### Evidence

`pnpm test:all` on 6 Dec 2026: type-check, lint, format, 82 unit and 291 integration tests passed, then the browser layer alone: 101 passed (7 skipped, the phone-only sweeps on the laptop). Twice before that the browser layer did not start: Vite 8 kept a lock naming a dev server that had already stopped, and on this PC asking Windows about a dead process answers "no permission" rather than "no such process", so Vite took it for alive; the stale lock was removed. The first of those runs also had one integration test, a queue job, time out at 30 s while that server was still shutting down; it passed in the next run.

### What this slice did not check

- The 73 requirements already met on 4 Dec were not checked again here; the reviewer's pass over the whole diff since Phase 0 comes at the end of the phase.
- Cloudflare's and the VM's settings (TLS versions, certificates, the redirect to HTTPS, network allowlists): Phase 0B.
- The read-only reviews ran no tests; every test they name was found to exist, and the new ones ran.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 2. (1) The new escaping test also checked the icon, which can never carry markup (initials and a CHECK-ed colour): it now claims the page only, and the V1.1.2 note says why the icon is safe. (2) Three notes misstated the code: the upload token lasts 15 minutes, not 5 (V14.2.1); backup codes are encrypted with XChaCha20-Poly1305, not AES (V6.5.2); the routes without an answer schema also include /healthz, /readyz, /version and the attendance stream (V15.3.1). Corrected. Also: eight open items had no slice; each now has one (13l, 13m, 13n) or waits for Phase 0B |
| 2 | PASS | Both fixed; every open item placed. The V16.1.1 note now names 13n |

## 13j: sign-in hardening

6 Dec 2026. Branch `phase-13j-sign-in-hardening`, on top of 13i (13e to 13j wait for CI). Synthetic data only.

### Result

| Finding (13i) | Now | Proof |
|---|---|---|
| An authenticator code worked again for up to 90 seconds, at sign-in or inside a session (V6.5.1) | Each code that passes is kept as a hash of the person's id and the code (`auth_code_uses`, a day at most, at once on erasure); the same code again is refused, "That code was just used. Wait for the next one."; of two sent at once, one gets in; a sign-in it would have opened is closed again | API: refused at sign-in (and nothing opened), refused inside a session, two at once give one 200 and one 401 |
| A one-time password never expired (V6.4.1) | One left unchanged for 7 days stops signing in, "This one-time password has expired. Ask your college for a new one."; a chosen password never expires | API: refused at 8 days, accepted at 6, a 400-day-old chosen password still signs in |

Moved: a passkey check that leaves the earlier session valid (V7.2.4) needs a passkey sign-in, which only the browser tests can make; it goes to 13m with the other session work. Rotating `AUTH_SECRET` without losing authenticator secrets (V11.2.2): the auth library takes versioned secrets, but our own cookie check and upload signing read `AUTH_SECRET` too, so it is a change to the env contract, made with the VM's secrets in Phase 0B (RUNBOOK section 8 says what a rotation breaks until then). Hashing backup codes (V6.5.2): low risk next to the authenticator secret under the same key, and they lock after 5 wrong; left Partial.

Found on the way: the queue's integration test timed out in two of four full runs. It drained the shared email queue one job a poll and looked only at the first of each batch, while a full run leaves hundreds of other files' emails ahead of its own. It now takes 100 at a time and looks at each; the next full run passed.

### Evidence

`pnpm test:int` on 6 Dec 2026: 293 passed (27 files), with the two new tests, which failed first (a used code: 200 instead of 401; an 8-day-old one-time password: 200 instead of 403), and the nightly sweep's new check of spent codes. Then `pnpm test:all`: type-check, lint, format, 82 unit, 293 integration and 101 browser tests passed (7 skipped, the phone-only sweeps on the laptop).

### What this slice did not check

- The two new messages on a phone: the codes map to them in the web app (unit test for the code step), but no browser test types a used code or an expired password.
- A sign-in whose session is closed again leaves the library's own record of that two-step sign-in spent: the screen sends the person back to the password step.


### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1, with a failing test first. At sign-in the library grants a "trusted device" for 30 days inside its own endpoint, before the reused code is found: a captured code sent with `trustDevice: true` got the 401 but kept the grant, and the next password sign-in skipped the code (the test saw it). The app never asks for one, so the flag is now always turned off on code checks. Also: a used code at sign-in sends the person back to the password step, since the library has already spent that sign-in |
| 2 | PASS | The fix and its test hold; nothing new |

## 13k: the logs

6 Dec 2026. Branch `phase-13k-logs`, on top of 13j (13e to 13k wait for CI). Synthetic data only.

### Result

| Finding (13i) | Now | Proof |
|---|---|---|
| Request lines named no college or person, and behind the tunnel showed the tunnel's address (V16.2.1, V15.3.4) | From the moment each is known, a request's lines carry its college id and its person's id; the incoming line carries the client's address, Cloudflare's `cf-connecting-ip` | API, the app's own log settings with the lines captured: the completed line names the college and the person, every incoming line the client's address |
| No named event for a sign-in attempt (V16.3.1) | Each step (password, code, backup code, passkey, password change, reset) is one line, `event: sign_in`: endpoint, status, the reason when refused, the person when known, and the email as a keyed hash so one account's failures count together | API: a wrong then a right password give two lines, 401 then 200 with the person, one email key, and neither the email nor the session token anywhere in the log |
| Worker and start-up lines were plain text, with no time; a newline in a message could split one (V16.2.4, V16.4.1) | One helper writes JSON with pino's level numbers for the worker, start-up and the database pool; the alert texts (`AUDIT CHAIN HEAD`, `AUDIT CHAIN BROKEN`, `Retention for`) stay in `msg` | The nightly chain check's line is read back as JSON |
| No time limit on a query: a few slow ones could hold every connection of the API | The API's pool cancels any query past 15 seconds; the worker, which does the long nightly work, keeps none | A pool with a 100 ms limit cancels a 1-second query and its connection works on |

The ASVS checklist: 128 met, 38 partly met, 12 planned, 75 not applicable.

### Evidence

`pnpm test:all` on 6 Dec 2026: type-check, lint, format, 82 unit, 295 integration and 101 browser tests passed (7 skipped, the phone-only sweeps on the laptop). The log test fails with the old settings: with the tunnel's address and no college on the lines, it found no line naming the college.

### What this slice did not check

- Where the lines go on the VM, how long they are kept and who reads them (Phase 0B), and the log inventory (13n).
- The "incoming request" line is written before the college is known, so it carries the request id, not the college; the request's other lines join it by that id.
- Alerts on the sign-in lines (failure spikes per email key): Phase 0B, with the alerting.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 4, with failing tests first. (1) The auth library wrote its own plain, coloured lines to the console (every wrong password), and on an unexpected error the raw error, whose detail can quote an email: its logger now goes through our helper, the message only; a test watches the console during a refused sign-in. (2) One plain console line was left in the API ("Auth email not queued"): through the helper now. (3) V16.3.1 claimed more than was proved: a refused code at sign-in names no account. It is Partial, says so, and a refused code line has a test. (4) The 15-second limit could turn a write waiting behind a large import, or the chain check on a large log, into a server fault: a cancelled query now answers 503 "busy" with Retry-After, and the chain check takes its own 120 seconds; a 1,000-row import measured 3.6 s on the PC |
| 2 | PASS | All four fixed, nothing new. For Phase 0B: the 120-second chain check is longer than Cloudflare's usual 100-second limit, which only a very large log would reach; and whether accepting an invite should write a sign-in line |

## Merged: 13e to 13k

6 Dec 2026. Kishan made the repository public until launch, so GitHub Actions runs again at no cost. 13e and 13f merged on their own green runs. 13g to 13j each failed only CI's 15-minute limit on the browser job, which the accessibility sweeps had outgrown: the job is now three parallel ones (phone, laptop, offline and performance), and those four slices went in through 13k's pull request (#26), whose exact head commit passed all eight checks. Each slice had passed its own review.

## 13l: smaller fixes from the checklist

6 Dec 2026. Branch `phase-13l-smaller-fixes`. Synthetic data only.

### Result

| Finding (13i) | Now | Proof |
|---|---|---|
| On a shared computer, the next person could see the last one's screens until each reloaded: answers stayed in memory across a change of person (V14.3.1) | When the signed-in person changes (sign-out, a session ended elsewhere, another sign-in), every answer in memory but "who is signed in" is dropped | Browser: one student raises a rights request and signs out; a second signs in in the same tab with the server held back; nothing of the first shows. Failed first: the first student's request was on the second's screen |
| The journal limit counted per sign-in, so signing in again multiplied it (V2.4.1) | 10 an hour per student as well (the college's setting `journal.per_hour`), new or made again, counted by request under a lock per person | API: with one place left, three requests at once from three sign-ins give one 200 and two 429; making one again is refused too; ten files the night job just touched do not count |
| An id from the address bar went into API paths as typed (V1.2.2) | Only a real id does; anything else becomes an id that names nothing, and the screen says "not found" | Browser: `/records/me%3Fx=1` asks the server for nothing of that name |

Not done here, and why:

- Each process holding only its own secrets (V13.3.2): it changes which variables the API and the worker need, and the VM's env files, one per container, are made in Phase 0B. Noted there.
- The people search term in the query string (V14.2.1): it is a background request, not an address the browser keeps, and our own logs drop query strings; what remains is the edge's request log. For Kishan: accept, or move the search to a POST.

The ASVS checklist: 130 met, 36 partly met, 12 planned, 75 not applicable.

### Evidence

Type-check and lint clean, 82 unit tests, the integration suite, and the browser tests named above on the phone; the full run is CI's, on the pull request.

### What this slice did not check

- The cache is dropped on a change of person, not on a timer: a person who stays signed in keeps their own answers in memory, as before.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 4, all on the journal limit. (1) It counted files by when they last changed, and the night job changes them: ten journals expiring together would have locked a student out for an hour. (2) Making one journal again and again never raised the count. (3) Requests sent at the same moment all saw room. Now it counts the requests themselves (one audit entry each), inside the transaction, under a lock per person; the number is the college's setting. (4) V2.4.1 said met while share cards are still limited per sign-in: Partial again, with what holds them (the render queue) |

| 2 | PASS | All four fixed, nothing new |

13l merged on 6 Dec 2026 (#27), its exact head commit green on all eight checks.

## 13m: session controls

6 Dec 2026. Branch `phase-13m-sessions`. Synthetic data only.

### Result

| Finding (13i) | Now | Proof |
|---|---|---|
| A person could end all their other sessions, not one chosen one (V7.5.2) | "Sign out" beside each other session on the security screen | API: the chosen one ends, the others stay; this one is refused (it ends by signing out); another person's is not found. Browser: the list goes from two to one |
| The principal could end a person's sessions only by blocking them or replacing their password (V7.4.5) | "Sign out everywhere" in the person's sheet: after the fresh check, audited, and they sign in again as usual | API: both sessions end, the audit entry is there, the person signs in again, a professor is refused |
| A passkey check opened a new session and left the old one valid (V7.2.4) | The session it was made from ends; its push subscriptions move to the new one | Browser: password, then the passkey check: one session listed, not two. Failed first with two |
| No proof that a half-done operation leaves nothing (V2.3.3) | No code change: it holds for the API's own operations. Still partly met: the auth library's hooks write in separate statements | API: the queue fails after the person is written; no person, no audit entry; the same request then works |

For Kishan (a contradiction, not changed silently): ASVS V7.5.2 also asks for the password or a factor again before a person ends their sessions. Since Phase 0A the rule here is the opposite on purpose, with a test: any session of yours, however old, can end the others, so the owner can always throw out a thief. Asking again first would be safer against a thief ending the owner's sessions, and worse for an owner without their phone. Left as it is; say if you want it changed.

Still partly met: ending every user's sessions at once (rotating `AUTH_SECRET` does it today), and an authenticator code typed inside a session keeps that session's token.

The ASVS checklist: 130 met, 36 partly met, 12 planned, 75 not applicable.

### Evidence

Type-check and lint clean, 82 unit and 303 integration tests; on the phone, the sign-in, passkey, people, removal, attendance and review journeys. The full browser run is CI's, on the pull request.

### What this slice did not check

- A phone that really receives a push after its session was replaced by a passkey check (Phase 0B, real phones): the subscription rows move, by the code.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 3 gaps in the proof, none in the code. (1) V2.3.3 said met on one forced failure, while the auth library's hooks write in separate statements: partly met again, with that named. (2) Nothing proved the fresh check on the principal's "sign out everywhere": with the check 11 minutes old it is now refused, and the person's session stays. (3) Nothing proved the push subscription moves to the new session: a test now replaces a session and finds the subscription on the new one, and another person's session untouched |
| 2 | PASS | All three fixed, nothing new |

13m merged on 6 Dec 2026 (#28), its exact head commit green on all eight checks.

## 13n: the security documents

6 Dec 2026. Branch `phase-13n-documents`. Synthetic data only.

### Result

| Finding (13i) | Now |
|---|---|
| No table of who reads and writes which fields (V8.1.2) | SECURITY.md section 12: one table per resource, by role, with the status or setting each rule depends on, drawn from the routes as they are |
| No log inventory (V16.1.1) | SECURITY.md section 13: each log, what a line holds and never holds, how long it is kept, who reads it. Where they are stored on the VM is Phase 0B, so partly met |
| No bill of materials (V15.1.2) | Every CI run writes a CycloneDX list of everything in the image and keeps it 90 days |
| The scans ran only on pull requests (V15.2.1) | CI also runs every night |

### Found on the way, fixed here

- **Attendance could be taken for a cancelled session.** Writing the field table showed the attendance module never looked at a session's status: a professor could open a window on a cancelled session, and a window open when the session was cancelled went on taking scans. Now a cancelled session is not found by the attendance routes, as in the sessions module, and cancelling closes its open window. Test first: the scan after the cancel answered 200.

### Looked at, not changed

- **`can()` in the journal module** (a leftover from the plan). Every route's permission is checked by the router before its handler runs; the journal's record-level rule is "your own only", and its queries filter on the person's id, so another person's export or record cannot even be loaded. A `can()` call on top would add nothing; the generated authorisation tests cover the routes.

The ASVS checklist: 133 met, 34 partly met, 11 planned, 75 not applicable.

### Evidence

Type-check and lint clean, the unit and integration suites. The new CI steps (the bill of materials) are proved by the pull request's own run.

### What this slice did not check

- The field table was drawn from the route declarations and the main handlers, then spot-checked; a cell may still be wrong where a handler has a rule the table's author did not read (the author's own list: what the data bundle and the journal leave out when marks are hidden, the import's row fields).
- For Kishan, from that table: a professor and the principal can read a student's record while it is still a draft, by its id. SPEC does not say either way.
- The first nightly run.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 7, all small. The field table: date of birth is written without the fresh check when a student is added, and is read in a data bundle; the scan's position and selfie depend on the student's consent. Both cells corrected. The log inventory said no line holds a database error's message: the "selfie not stored" line did, and now logs the code only; queue and pool faults are named in the inventory. CI: the nightly run and a push to main shared a concurrency group and could cancel each other (the event is in the group now); the bill of materials is written even when the scan before it fails. Attendance: a window slipping in at the moment of a cancel could still take scans; the scan itself now refuses a cancelled session. One stale checklist note (V16.2.3) updated |
| 2 | PASS | All seven fixed, nothing new |

13n merged on 6 Dec 2026 (#29), its exact head commit green on all eight checks, the bill of materials among them.

## 13o: the attendance and showcase settings

6 Dec 2026. Branch `phase-13o-settings`. Synthetic data only.

### Result

Until now the principal could change only the marking and sharing settings; how attendance is taken and how much a batch may show were defaults that only a database change could alter. Settings now has two more cards:

- **Attendance:** how long a window stays open (1 to 120 minutes); fingerprint, face or screen lock at the scan; a selfie at the scan; and the check that the phone is at the college, with the college's place (latitude, longitude, "Use where I am now") and a distance of 50 metres or more. The next window opened takes them.
- **Showcase:** how many records of one dish a batch may show (1 to 12).

Each change is audited with the values before and after. Only the principal reads or writes them.

| What | Evidence |
|---|---|
| Read, change, audited; a professor refused | API: defaults read; a professor gets 403 on both; the change comes back, and the audit entry holds before and after |
| The location check needs a place | API: on without a place, or with a latitude off the map, is refused. Browser: "Set the college's place." beside the field |
| The next window takes the settings | API: 15 minutes and the three options on a window opened after the change |
| The screens | Browser, phone and laptop: both cards saved, still there after a reload, accessible; the principal's sweep of every screen still passes |

### Left out, and why

- **A map to pick the place** (the plan's words). A map needs tiles from another company's servers: a new sub-processor, new hosts in the CSP, and each principal's address sent to them. Two numbers and "Use where I am now" do the job standing in the college. For Kishan, if he wants the map.
- **The other settings** (`journal.per_hour`, the AI limits, the retention days, the erasure hold): server rules or lawyer's points, not a principal's day-to-day choice; the super-admin sets them.

### Evidence

Type-check and lint clean; the attendance, showcase and platform integration suites (41); the settings, audit and principal-sweep browser tests on phone and laptop. The full run is CI's, on the pull request.

### What this slice did not check

- "Use where I am now" on a real phone: the test types the numbers, since a test browser has no position.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 2. (1) "Use where I am now" stored the device's position to about a metre, in the setting and the audit log, unclassed: pressed at home it is a person's exact spot. The button now says to stand at the college, the place is kept to 4 decimals (about 11 metres), and DATA_MODEL classes it. (2) The answer was checked against the write rules, so a value stored before them (a 30-metre radius) would have made the card fail with no way to fix it from the screen: the answer is now the stored values as they are; a test stores 30 metres, reads it, and saves over it |
| 2 | FAIL | 1: the audit entry still held the place as sent, and an API caller could send it to a metre. It now holds the same four decimals as the setting; a test sends six and finds four in both |
| 3 | PASS | The fix and its test hold; nothing new |

13o merged on 6 Dec 2026 (#30), its exact head commit green on all checks.

## Whole-project review (the Phase 13 exit gate)

6 Dec 2026. Branch `phase-13p-whole-review-fixes`. Five read-only reviewers, one per area, each over the whole of main at 44ce88c. Synthetic data only.

| Area | Result | Findings |
|---|---|---|
| 1. Sign-in, sessions, the platform layer | PASS | None |
| 2. The lab loop (records, photos, marking, journal, AI) | FAIL | 2 |
| 3. Attendance and sharing | FAIL | 4 |
| 4. People and their data lifecycle | FAIL | 4, and 1 lesser |
| 5. Schema, RLS, the web app, the deploy surface | FAIL | 3, and 1 low |

None let one college reach another's data, or one person another's.

### What was found, and what was done

Each fix began with a test that failed.

| # | Finding | Fix | Test |
|---|---|---|---|
| 2.1 | A record's 200-line cap held per request only: lines kept from "another device" were added on top, without end. A client that always sent an old version wrote a 20,000-character revision on every save | The cap is on the record after the merge (400 above 200). Conflict revisions keep the newest 20 per record and section | sync: "refuses a table that would leave a record with over 200 lines, sent in pieces"; "keeps at most 20 conflict revisions of a section" |
| 2.2 | A photo that reached the server after the window was stored as late, but no screen said so | The record shows "Sent after the photo window closed: Photo n" | Browser, records: the badge on a late photo |
| 3.1 | The six typed digits are easy to forward, and nothing marked a typed entry | Flag `typed_code`, shown on the roster as "Typed" and to the student. ADR-0008 records the fallback and its limit | attendance J6.2: the QR scan unflagged, the typed one flagged |
| 3.2 | Two professors opening at once, or a correction racing a scan, answered 500 | The second open returns the first's window; the correction takes over the scan's entry (its history says "present" before) | attendance: three rounds of both races at once |
| 3.3 | The live roster stream had no end on an error: the screen froze | try/finally ends the response; the error is logged; the screen reconnects | Not tested: a database failure mid-stream cannot be made on demand in the suite |
| 3.4 | A window past its time kept its secret until someone next used attendance | The nightly job closes such windows | Covered by the nightly run; the request-time close is tested |
| 4.1 | The date of birth was never cleared at 18, though PRIVACY and DATA_MODEL say it is | The nightly job clears it | retention: "clears the date of birth at 18, …" |
| 4.2 | Five retention rules were never enforced: notifications, announcements, shares (a year), AI use (13 months), failed sign-ins (a day) | The nightly job deletes them | Same test (shares by code review: a share needs a whole record to set up) |
| 4.3 | Erasure left the plain hash of the person's address in the sign-in counter | Erasure deletes it | removal: "erases at once …" checks the counter is gone |
| 4.4 | One failing file or person stopped the rest of the night for that college | Each step is tried on its own; the first error fails the night once everything else has run | Not tested on its own: needs a storage that fails for one key only |
| 4.5 | The principal could write a name back onto an erased person | Erased people answer 404 to every change | removal: PATCH answers 404 after erasure |
| 5.1 | The super-admin role could rewrite the consent ledger and status history, and read the erasure archive's contents | Migration `20261206100000_platform_ledgers`: those rights revoked; the archive readable by column, without its contents | catalog: four new checks on the platform role; the erasure trace check now proves the person has no archive row |
| 5.2 | No deploy path: the image cannot migrate | RUNBOOK section 6 says so. A Phase 0B task, with the cloud accounts | — |
| 5.3 | RUNBOOK told prod rollback to use the down steps, several of which destroy data | Roll back by image; undo a schema only from the pre-deploy backup | — |
| 5.low | A Dockerfile line held a literal `\n` | Line continuations restored | The image build in CI |

### For Phase 0B

- Photo uploads: `photos.ts` says they become presigned S3 PUTs, while SECURITY.md and the CSP (`connect-src 'self'`) assume files only go through the API. Phase 0B decides one and makes the two agree.
- An unknown host gets its 404 from the tenant lookup before the rate limiter counts it: one database lookup each. It matters only if the tunnel accepts any subdomain.

### What this did not check

- The live roster's error path (3.3) and the nightly job's keep-going path (4.4) run only in code review.
- The reviewers ran nothing; their reading was bounded by the files listed in each report.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 3. (1) The live roster's new error log wrote the whole error, and a database error can quote values: it now logs the window, the error's name and the database code, constraint and table, as the rest of the API does. (2) The nightly job kept only its first failure, and the bundle step outside the catch could replace it: the bundle step is caught too, and two or more failures are thrown together, the count and the first message in the line. (3) The erasure trace check no longer searched the archive's unreadable contents for the person's name in someone else's row: it searches them again, as the owner role |
| 2 | PASS | All three fixed. A note taken up: when several steps of a college's night fail, the worker's log line now names each one by its error name and database code, not only "AggregateError" |

The whole-project review fixes merged on 6 Dec 2026 (#31), the exact head commit green on all eight checks.

## 13q: the full-class load test and an incident walk-through

6 Dec 2026. Branch `phase-13q-load-test`. Synthetic data only.

### The full-class load test

`apps/api/test/submit.load.test.ts`: 100 students of one batch, each signed in with their own session and a draft that starts with the dish's lines, write the method and submit, over real HTTP to the API on its own port, through the database with row-level security, spread across 60 seconds. On this PC (local PostgreSQL 18):

| Requests | Failed | Median | p95 | Max | Target |
|---|---|---|---|---|---|
| 200 in 59.4 s | 0 | 9 ms | 13 ms | 29 ms | p95 under 800 ms, errors under 1% |

All 100 records end submitted. It runs in CI with the scan load test (`pnpm load`, renamed from `load:attendance` as it now runs both).

**A change from the plan:** the plan names k6. These tests use the tool the attendance load test already uses (Vitest over real HTTP), so no new tool is installed and CI runs them on every pull request. k6 against dev and the prod stack, through the Tunnel, comes with Phase 0B, as TEST_PLAN says; that run measures the VM, which this PC does not.

### The incident walk-through

On paper, with the clock running, against `docs/INCIDENT_RUNBOOK.md` and the app as built. **Scenario (S1):** at 10:05 a professor reports their password was phished. At 09:40 someone signed in as them, added a passkey, and amended the marks of three signed-off reviews.

| Minute | Step | What the app gives | Finding |
|---|---|---|---|
| 0 | Time of awareness written down; incident note opened | — | — |
| 2 | Contain: the principal blocks the professor | Block on the People page ends every session at once; sign-in refused | Works |
| 5 | Evidence: the trail | Audit screen filtered to the professor: `review.changed` with before and after, and `passkey.added`, sign-in lines with the email key and IP in the logs | Works |
| 10 | Remove the attacker's way back in | — | **Gap:** no screen removes another person's passkeys or authenticator, and a one-time password is refused on a blocked account, so the principal would have to unblock first, and the phished password would work again. Fixed: `pnpm admin account:lock` (see below). A screen for this, the lost-factor recovery path, stays a decision for Kishan |
| 15 | Undo the damage | The reviewer amends each mark back with a reason; the history keeps both | Works, with a fresh check |
| 20 | Severity and clocks | S1: marks changed by an outsider. The college at once; CERT-In within 6 hours | Contacts in section 5 are still TO FILL: a go-live item |
| 30 | Reopen | The principal unblocks (or `account:reopen`); the professor signs in with the one-time password from `account:lock` and sets a new password and MFA | Works, in that order |

**Added:** `pnpm admin account:lock` and `account:reopen` (`apps/api/src/incident.ts`). Run as the app role in the college's context, so row-level security keeps every statement to that college; one transaction each; audited as the operator (`person.locked_by_operator`, `person.reopened_by_operator`, ids and counts only). `apps/api/test/incident.int.test.ts`: the account blocked with no session, passkey or authenticator left; a person with the same address at another college untouched; neither the old nor the new password opens it while blocked; reopened, the old one stays dead and the new one works and must be changed; both audit entries, without the address.

**Corrected in the runbook:** the taken-over account steps above; the principal's own account (no one in the college can block it, so the operator does); "turn off the affected module", a switch that does not exist (now: roll back the image, or put Cloudflare Access in front of prod); and the AI stop (the monthly stop, `ai.enabled` per college, or the provider key for all).

### What this slice did not check

- The load test on the VM, or through the Tunnel: Phase 0B.
- The walk-through was on paper. Sending the messages, and the operator's database steps, wait for prod.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 3. (1) The reopen order could not be done: a one-time password is refused on a blocked account, so the principal had to unblock first, when the phished password works again and the attacker could enrol their own factor. (2) The operator's database steps were free-hand statements as a role that passes row-level security, with no audit entry. (3) A taken-over principal had no way back. All three: `pnpm admin account:lock` and `account:reopen`, scoped by row-level security, one transaction, audited, tested; the runbook uses them |
| 2 | PASS | All three fixed; no new problems. Notes kept as they are: `account:lock` does not email the person (the operator is in touch during an incident), and `account:reopen` sets active even for an account that was only invited (the one-time password must still be changed) |

13q merged on 6 Dec 2026 (#32), its exact head commit green on all eight checks.
