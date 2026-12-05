# Phase 6 report: review and marking (J7)

5 Dec 2026. Branch `phase-6-review-marking`. Synthetic data only.

## Result

A professor works through the submitted records of the batches they teach, oldest first. The queue can be filtered by session, dish and student. Each record opens beside a review form: a rating from 1 to 5, marks out of the college's maximum, the chef's feedback, and a sign-off with their name and the time. Signing off opens the next record, so a class is marked in one pass; on a laptop Ctrl + Enter signs off. A record can go back to the student for correction with a note: it becomes a draft again, and the student sees the note on the record and in their inbox. A signed-off review changes only with a reason and a fresh passkey or code check, and the audit log keeps the old and new values. The principal decides whether reviews carry ratings and marks, and what students see of them. Hidden parts are left out of the student's own network answers, not just off the screen.

| J7 criterion (SPEC.md) | Evidence |
|---|---|
| J7.1 Queue of submitted records for the professor's batches, filterable by session, dish and student | API: the professor's records listed, filtered by student, the filter lists; another batch's professor sees none. Browser: the queue lists all eleven records, oldest first |
| J7.2 Rating 1 to 5, marks out of a configurable maximum, feedback, sign-off (name, time); record reviewed; student notified | API: signed off, record `reviewed`, status history, the inbox entry, read once and only by its owner; a draft stays the professor's; marks over the maximum refused. Browser: ten reviews in a row (phone: the button; laptop: Ctrl + Enter), the inbox lists them |
| J7.3 Hidden ratings or marks are absent from the student's API answers | API: keys absent from the student's record answer; the professor still sees them. Browser: the student's own network answer has no `marksAwarded` or `marksMax` after the principal hides marks |
| J7.4 Marking off: feedback and sign-off only | API: a rating refused, feedback signed off, the student sees no rating. Browser: the review form says marking is off and shows no rating |
| J7.5 A change after sign-off needs a passkey re-check and a reason; the audit has old and new values | API: the ordinary save refused once signed off; no reason refused; an old check asks for a fresh one; the audit entry has both values and the reason. Browser: marks changed with a reason |
| J7.6 Only the batch's professors review; a student never does | API: another professor gets 404, a student 403, on the queue, the review, the return |
| J7.7 Return for correction with a note; back to draft | API: draft with the note, sign-off cleared, the student told, edits and resubmits; a reviewed record is not returned. Browser: the return, the note in the inbox and on the editable record |
| J7.8 Printed PDFs keep blank signature spaces | Phase 7 (the PDF journal), with its templates |

## Evidence

`pnpm test:all` on 5 Dec 2026:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            53 tests
PASS  Integration    170 tests
PASS  Browser         51 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 168.5 KB compressed (budget 170 KB). The review, inbox and settings screens are separate chunks; only three navigation labels and the inbox count joined the first load.

### Browser QA script (PLAN.md Phase 6)

| Step | Result |
|---|---|
| Review ten records in a row on a phone and on a laptop | Browser test, both projects |
| Change marks after sign-off | Browser test (a reason); API test (the fresh check) |
| Hide marks and inspect the student's network responses | Browser test reads the student's own answer |
| Turn the module off mid-session | Browser test: the open review form says marking is off after a reload |

## How it works

- **Data** (migration `20261205130000_marking`): `assessments` (one per record), `assessment_components` (empty until rubrics), `notifications` (the inbox), `work_records.return_note` and `returned_at`. Every table has forced row-level security and composite tenant keys.
- **Permissions:** `records.review` (professors, for the batches they teach) and `settings.manage` (the principal).
- **Sign-off and changes:** saving a draft is free; signing off (`POST /review/sign-off`) and changing after sign-off (`POST /review/amend`) each need a passkey or code check in the last 10 minutes, as SECURITY.md section 2 says for marks. The re-check sheet appears at most once per 10 minutes while marking.
- **What students see:** the review is part of the record's answer: for the student only once signed off, and only the parts the college shows.
- **Settings:** one reader for every college setting (`apps/api/src/settings.ts`), shared with AI help.

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| A fresh check for every sign-off | Signing off needs a passkey or code check in the last 10 minutes (SECURITY.md section 2), so a long marking session asks about every 10 minutes | Ask only for changes after sign-off (SPEC J7.5's minimum), for faster marking |
| Who reviews | Professors of the batch. The principal reads every review but does not mark by default | Give the principal `records.review` |
| The next record after a sign-off | The oldest waiting record of the professor's batches, whatever filter was on | Keep the queue's filter |
| Marks steps | Half marks (0.5) | Any two decimals |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| Blank signature spaces in printed PDFs (J7.8) | The PDF journal is built in Phase 7 | Phase 7 |
| Push for reviews and returns | The inbox is the record of truth; push needs VAPID keys and the worker | Phase 10 (announcements and push) |
| Rubric rows | `assessment_components` is ready and empty | When the college asks |
| Earlier text versions on the screen (Phase 5 note) and removing a set-aside photo from a submitted record (Phase 5 note) | Not needed for marking | Phase 12 hardening |

## Not checked

- WebKit (iPhone) and real phones: Phase 0B.
- The re-check sheet in the browser: the professor signed in with a passkey moments earlier, so it did not appear; the API test covers the stale case.
- A professor with hundreds of sessions in the filter lists: the lists are not paged.

## Review

Pending.
