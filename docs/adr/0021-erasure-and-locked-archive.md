# ADR-0021: Erasure, the tombstone and the locked archive

Status: Accepted (Claude, 5 Dec 2026, under Kishan's standing delegation of routine decisions). Builds PRIVACY.md section 7. The hold is 365 days (Kishan, 10 Dec 2026).

## Context

J12 asks that a deleted person, after 15 days of grace, cannot sign in and appears nowhere in the app. PRIVACY.md section 7 adds that DPDP Rule 8(3) may require keeping data for a year after processing, and leaves that to the lawyer as one setting, `erasure.statutory_hold_days`, with both values tested. The audit log is append-only and hash-chained, so its rows cannot be changed or removed. The consent ledger is append-only too, as the proof of consent.

## Decision

- **A tombstone, not a removed row.** The person's `users` row stays, so the audit log, status history and other people's records keep valid references, but its identity is wiped: name "Erased person", an address under `erased.invalid`, no URN, no date of birth, status `erased`. No screen lists an erased person.
- **What goes.** Their records (and with them lines, revisions, share events, showcase picks and export items), assessments of those records, attendance, files and media rows, devices, push subscriptions, sign-ins (sessions, passwords, passkeys, second factors, verifications), consent entries, inbox, batch places, roles, grants, invites and emails. Audit rows stay: they hold ids and staff-typed reasons, never the person's own name, address or URN.
- **A staff member's name leaves their sign-offs.** Erasing a professor replaces `signoff_name` on the reviews they signed with "Erased person" (the sign-off keeps its date). Journals already downloaded cannot be recalled.
- **The locked archive.** With a hold above 0, the data goes first into `erasure_archive`. The app role may add a row and delete it when its date comes, and read only its id, person, date and file keys, never `payload` (column-level privileges). Dish photos and parent-letter scans stay where they are until then; selfies and journal files go at once whatever the hold. A hold of 0 deletes everything at once.
- **Files through the purge.** Every file to remove is listed in an archive row (due at once, or when the hold ends); the nightly purge removes the file, then the row, so a failure is tried again the next night. Without storage the purge stops rather than drop rows.
- **Narrow ways through append-only tables.** `erase_consent_entries(person)` (security definer) deletes one person's consent entries, only while they are `deletion_pending`, only in the current college; `erase_function_notes(person)` (security definer, audit A48) blanks, on the same terms, a planner's note on a function that names them by full name or URN. `erase_function_version_names(person)` (security definer, audit A65), on the same terms, turns the staff member's name kept in an issued prospectus version into "Erased person". `college_ids()` gives the nightly job every college's id, suspended ones too (suspension stops access, not the duty to erase), nothing more.
- **One nightly job.** `retention-nightly` (pg-boss, 03:00 India time) runs college by college: erasures due, archive rows due, selfies past their date, journal files past 30 days, the AI cache, email rows after 90 days, sessions 30 days after expiry, invites 30 days after use or expiry. One college failing does not stop the others.
- **Audited.** The erasure and each purge are audit entries of the system, and the erasure is in the person's status history.
- **Proof.** The integration test scans every text column of every table, as the platform role, for the erased person's name, address and URN, at both hold values, and for an erased professor.

## Alternatives considered

- **Deleting the `users` row.** Breaks the references of audit rows (which cannot change) and other people's records.
- **Keeping the data in place and hiding it.** Every query in the app would need a filter, and one missed filter shows an erased person.
- **A separate archive database or bucket.** Stronger separation, but another service and set of credentials on the one VM; the column grant gives the same guarantee to the app role.

## Consequences

- ~~The platform role (super-admin CLI) can still read the archive; that is the point of keeping it.~~ Amended: since 6 Dec 2026 (migration `platform_ledgers`) no app or super-admin role can read what the archive holds, only the database's owner.
- Free text that staff typed about a person (a reason, a caption, feedback) stays where it was typed unless it was part of the person's own records. The screens ask staff not to name students in captions; reasons stay in the audit log.
- Erasure at course end + 1 year, with its two warnings, was built in Phase 13 and goes through the same erasure, hold included (PRIVACY.md section 7).
