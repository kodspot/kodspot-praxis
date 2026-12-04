# Phase 3 report: lab sessions (J3)

5 Dec 2026. Branch `phase-3-sessions`. Synthetic data only.

## Result

A professor plans a lab for a batch they teach: kitchen lab or outside activity, day and start time, one to six dishes, the photo upload window, and whether students may pick another dish from the subject's syllabus. They can change it, copy it to another batch or day, or cancel it. Students see their batch's sessions for today on the home screen; other batches do not. The principal sees and plans for every batch. The principal sets each subject's syllabus dishes on the academic screen.

| J3 criterion (SPEC.md) | Evidence |
|---|---|
| J3.1 Create a session for a batch: kind, date, 1 to 6 dishes, upload window, another-dish choice | API: the principal plans for any batch, a professor only for a batch they teach (404 for another, 403 for a student); the day falls in the batch's term; 09:30 is stored as 09:30 college time. Refused with the field named: 7 dishes, none, a repeat, another dish without a subject, a subject from another programme, a bad time, a window under 30 minutes, another college's dish or batch. An archived dish is refused for a new menu but stays on a menu that has it. Browser: the planner offers only the professor's batch and stops at six dishes |
| J3.2 That batch's students see it on the day; other batches do not | API: today's list holds the batch's session for today, not tomorrow's (that is in "coming up") and not another batch's; another batch's session by id is a 404. Browser: the student sees today's lab; a student of the other batch sees "No lab today" |
| J3.3 Copy a past session to another batch and date with its menu | API: a session from 360 days ago is copied to another batch; the copy keeps the menu in order and records where it came from; a professor cannot copy a session they cannot see. Browser: a professor copies a six-dish lab to tomorrow |
| J3.4 A professor sees only their batches' sessions; the principal sees all | API: lists, reads, changes and cancels are scoped, and a session of another batch looks the same as one that does not exist |
| J3.5 An outside activity needs no dishes; attendance only at launch | API: made without dishes, refused with one. Attendance comes in Phase 6 |
| Syllabus items per subject (PLAN.md deliverable) | API: the principal replaces a subject's list, everyone reads it, a professor is refused, another college's dish is refused, the change is audited. Browser: the principal adds a dish on the academic screen |

## Evidence

`pnpm test:all` on 5 Dec 2026:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            32 tests
PASS  Integration    114 tests
PASS  Browser         43 tests (phone, laptop, offline)
```

First-load JavaScript: 165.4 KB compressed (budget 170 KB). The sessions screen is its own 3.0 KB chunk, and the home screen's "today" section is a 0.7 KB chunk whose request starts with the home screen, so it does not wait for the chunk.

### Browser QA script (PLAN.md Phase 3)

| Step | Result |
|---|---|
| Create a session with 7 dishes | Browser test: the add button stops at six. API test: seven are refused |
| Create one for a batch you do not teach | Browser test: not offered. API test: 404 |
| Copy last year's session | API test copies a session from 360 days ago to another batch; the past list reaches two years back, a page of 100 at a time. Browser test copies to another day |
| Open student home on a day with no lab | Browser test: "No lab today" |

## How it works

- **Who sees what.** Two new permissions: `sessions.read` (every role) and `sessions.manage` (principal and professor). The record-level rule lets whoever holds `academic.manage` (the principal) reach every batch, a professor the batches they currently teach, and a student their current batch. Lists are narrowed in SQL and every row is still checked with `can()`.
- **Days and times.** "Today" is the college's day (its time zone, Asia/Kolkata by default) by the server's clock. The planner sends a day and a local time; the server turns them into an instant.
- **Changes.** The kind and batch of a session never change; to change them, cancel and plan again. The menu is replaced as a whole. A cancelled session is archived and written to the status history; it cannot be brought back. Every change is audited with ids only.
- **Lists** come a page of 100 at a time, ordered by start, with a "Show more" button: a college's year can run to a thousand sessions. "Past" reaches two years back, so last year's session for the same semester can be found.
- **Copying** opens the planner with the menu, subject, start time, window and choice filled in; the professor picks the batch and day.

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| Who "sees every batch" | Whoever holds `academic.manage` (the principal) | A separate permission, if someone should see all sessions without running the academic structure |
| Copying from a batch a professor no longer teaches | Not allowed: they cannot see it. The principal can copy anything | Let professors see their past batches' sessions (no student data in them) |
| Moving a session after students opened it | Allowed for now: there are no records yet. Phase 4 will refuse to remove a dish that has records | |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| Records from a session, and picking another syllabus dish | The record editor | Phase 4 |
| Extending or reopening the upload window | Photo uploads | Phase 5 |
| Attendance for sessions | Attendance | Phase 6 |

## Not checked

- WebKit (iPhone) and real phones: Phase 0B.
- Two sessions for one batch on one day are allowed and both show; not tested with a real timetable.
- The deploy workflow (Phase 0B) must run the permission and role sync after migrating; noted in the RUNBOOK.

## Review

Reviewer agent, four rounds.

| Round | Verdict | Findings |
|---|---|---|
| 1 | FAIL | 4: lists stopped at 300 sessions without saying so (so last year's session could not be found); year 0 reached the database (500); the change audit left out the subject, term, window and another-dish choice; editing a session dropped a subject archived since |
| 2 | FAIL | 1: the new list cursor was checked for shape only, so an impossible date or id reached the database (500) |
| 3 | FAIL | 1: a cursor dated before 1942 passed; India's offset then had seconds, which the database driver writes in a form Postgres refuses |
| 4 | PASS | All fixed, each with a test that fails without it. Tenant isolation, batch scoping, races, menu rules and time-zone handling were sound from round 1 |

One full run in between had two browser failures that were not real: the API source was edited while the browser tests ran, so the dev server restarted under them (a 502 and an unanswered password change). The browser layer was run again on the final commit.
