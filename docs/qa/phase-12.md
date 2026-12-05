# Phase 12 report: block and delete (J12)

5 Dec 2026. Branch `phase-12-block-and-delete`. Synthetic data only.

## Result

In a person's sheet the principal can block the account with a reason: every session of it ends at once, their next tap shows the sign-in screen, and sign-in is refused; unblocking restores it, with nothing lost. Deleting an account, with a reason, signs them out, emails them that the account will be erased in 15 days, and shows the date in the list; the principal can undo it until then. When the 15 days pass, the nightly job erases the person: their identity becomes an empty "Erased person" tombstone and their records, photos, attendance, consents, devices and sign-ins are deleted, so nothing of theirs appears anywhere. Several people can be blocked or deleted at once from the list; more than 5 needs the typed phrase ("DELETE 6") and a passkey or code check in the last 10 minutes. Every step is audited.

The legal point on keeping data a year (Rule 8(3)) is one setting, `erasure.statutory_hold_days`: with 365 (the default until the lawyer answers) the erased data waits a year in a locked archive that no screen or role of the app can read, then goes; with 0 it goes at once. Both are tested.

| J12 criterion (SPEC.md) | Evidence |
|---|---|
| J12.1 A block ends every session at once and refuses sign-in; an unblock restores access; data untouched | API: the student's session answers 401 right after the block, sign-in is refused, unblocking brings it back; not one's own account, not by a professor. Browser: the student's next tap shows the sign-in screen |
| J12.2 Deleting starts 15 days of grace; the person is told; the principal can undo it in that time | API: the date 15 days on, the notice email queued, the list showing the date, the undo; nothing erased once undone. Browser: deleted and undone from the sheet |
| J12.3 After the grace the person cannot sign in and none of their personal data appears anywhere | API, with the clock moved: nothing on day 14, erased on day 16; their record and file gone; a scan of every text column of every table finds no trace of their name, address or URN; sign-in refused; not in the list. With the one-year hold: no trace outside the locked archive, which the app's role cannot read; a year on, the archive and the file are gone too |
| J12.4 More than 5 in one action needs a passkey re-check and a typed confirmation | API: an 11-minute-old check refused, a wrong phrase refused, then done for 6; 5 needs neither. Browser: six selected, the button stays off until the phrase is typed |
| J12.5 Every action writes an audit entry | API: blocked, unblocked, deletion requested, undone, and the bulk actions, with their reasons |

## Evidence

`pnpm test:all` on 5 Dec 2026, after review round 2:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            79 tests
PASS  Integration    242 tests
PASS  Browser         65 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 168.8 KB compressed (budget 170 KB).

The browser test found a real gap before review: when a session ended elsewhere, the app kept showing screens with errors instead of the sign-in screen. Any 401 from the API now makes the app ask again who is signed in.

### Browser QA script (PLAN.md Phase 12)

| Step | Result |
|---|---|
| Block a signed-in student and watch their next tap | Browser test: the sign-in screen |
| Delete, undo on day 14, delete again and pass day 15 | Browser test (delete, undo); API test with the clock moved (nothing on day 14, erased on day 16) |
| Select six people and try to delete them | Browser and API tests (the phrase, and the recent check in the API test) |

## How it works

- **API** (`apps/api/src/modules/removal.ts`): block, unblock, delete, undo, bulk. Undo returns the status from before, read from the status history.
- **Worker** (`apps/worker/src/erasure.ts`, queue `retention-nightly`): erasure and the nightly retention, college by college (ADR-0021).
- **Data** (migration `20261205190000_erasure`): `erasure_archive` with a column grant, `erase_consent_entries()` and `active_tenant_ids()`; setting `erasure.statutory_hold_days` (365).
- **Retention built here** (PRIVACY.md section 7): selfies past their date (the Phase 8 deferral), journal files past 30 days (the Phase 7 deferral), the AI cache, emails after 90 days, sessions 30 days after expiry, invites 30 days after use or expiry.

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| `erasure.statutory_hold_days` (a legal point, PRIVACY.md question 2) | 365: the cautious reading until the lawyer answers | 0: erased at once after the grace |
| The deletion notice | An email to the person | Also a notice in the app's inbox (they can no longer sign in to see it) |
| Undo | Returns the person to how they were (active, invited or blocked) | Always to active |
| An erased professor's name | Replaced by "Erased person" on the reviews they signed, in the app and in journals made from then on (ADR-0021). Journals already downloaded keep it | Keep a signer's name on signed reviews, as a record of who marked |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| Erasure at course end + 1 year, with its two warnings (PRIVACY.md section 7) | A separate flow with its own warnings and screens | Phase 13 |
| Logs after 400 days, backups after 35 days | Those live on the VM and in S3 | Phase 0B |
| Import runs and ingredient requests after a year | Low volume | Phase 13 |
| `can()` with a resource in the journal module | Found in Phase 10 | Phase 13 |

## Not checked

- The nightly schedule itself firing at 03:00 on the VM (pg-boss's scheduler; the job is tested by calling it): Phase 0B.
- Deletion emails reaching real inboxes: Phase 0B.

## Review

### Round 1: FAIL, 6 findings and a decision, all addressed

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | The erasure itself was not audited or in the status history | An audit entry of the system for the erasure and for each purge; the erasure in the status history | API: both entries and the history. Failed first |
| 2 | `erasure_archive` had no rows in the field inventory | Rows for the payload and the rest, with class, retention and basis | DATA_MODEL.md section 8 |
| 3 | With the hold, selfies and journal files were kept a year | Only dish photos and parent-letter scans are held; selfies and journal files go at once | API: a selfie gone after erasure while the dish photo waits. Failed first |
| 4 | A failed file removal could leave a file for good, and no storage silently dropped rows | Every file goes through the purge: file first, then row; without storage the purge stops; the sweeps remove the file first | API: without storage the night fails and keeps the file; the next night removes it. Failed first |
| 5 | Single blocks and deletions bypassed the bulk gate | From the sixth in 10 minutes a fresh check; 30 an hour | API: the sixth one at a time refused with an old check. Failed first |
| 6 | Suspended colleges were skipped | `college_ids()` lists every college (the migration is not on `main`, so it was changed in place) | API: a suspended college is listed. Failed first |
| 7 | (Decision) An erased professor's name stayed on signed reviews | Replaced by "Erased person"; listed under Decisions for Kishan | API: a scan finds no trace of an erased professor. Failed first |

### Round 2: FAIL, finding 5 not closed

The count could still be passed: bulk calls of 5 never met it, and calls sent at the same moment read it before any was written. Fixed with one count for both routes, inside the transaction under a lock per person: more than 5 in 10 minutes, however they arrive, needs the fresh check (the typed phrase stays for a bulk call of more than 5). An index on the audit log by person and time keeps the count quick. API: after five single calls, a bulk call of one needs the check; of seven sent at once, five go through and two are refused. Both failed first.

Smaller points (round 1), also done: expired verification rows are swept, and a reset token's row goes with its person; export rows go after a year; consent entries are erased before media, and parent-letter scans are held or removed with them; the reason field says not to write the person's name.

### Round 3: PASS

Finding 5 confirmed closed, with nothing new. The reviewer noted two strict-but-safe edges, left as they are: ids a bulk call skips still count toward the limit, and a principal at the limit with an old check gets 403 rather than 409 for someone already blocked.
