# Phase 1 report: people and permissions (J1)

4 Dec 2026. Branch `phase-1-people`, stacked on `phase-0a-foundation`. Synthetic data only.

## Result

The principal can set up the college's programmes, batches, semesters and subjects, add people one by one or import a class, and control who may do what. New people get an emailed single-use link (sent by the new background worker) or a one-time password shown once. Students under 18 are marked, and their optional features stay locked until the principal records their parent's letter. Everything runs on the PC; the exit criterion "green on dev" waits for Phase 0B.

| J1 criterion (SPEC.md) | Evidence |
|---|---|
| J1.1 Add a student (name, email, URN, date of birth, batch) and a professor | API: "adds a student with an emailed invite…", "adds a professor with a one-time password…". Browser: "a principal adds a student…" |
| J1.2 Single-use invite link, or a one-time password shown once; the first sign-in forces a new password | API: invite link sets the password once, an expired link is refused, a one-time password forces a change. Worker: sends once, stores only the token's hash, keeps only the newest link, records failures without the address. Browser: email caught by Mailpit, link, new password, sign-in |
| J1.3 CSV upload with a per-row report; the same file twice creates no duplicates | API: bad email, duplicate URN, unknown batch and missing date of birth reported per row; second run creates no one. Browser: paste, check, import, check again |
| J1.4 Batch changes keep the history | API: the old membership is closed, a new one opened, audited |
| J1.5 Grant and revoke catalogue editing; effective on the next request | API: the professor's permissions change on the next request, both ways |
| J1.6 A professor cannot add or delete students, by screen or API | API: refused with 403; sees only their own batches' students. Browser: no add button, import refused. (Deleting people is J12.) |
| J1.7 Staff enrol MFA before any other screen | Phase 0A auth tests; every staff browser test enrols a passkey first |
| J1.8 Under 18 marked; optional features locked | API: date of birth kept only for minors; consent locked until a parent letter; withdrawing always works |
| J1.9 No public sign-up; every action audited | Auth test "has no public sign-up"; the API tests assert the audit entries of every action (ids and field names only) |

## Evidence

`pnpm test:all` on 4 Dec 2026:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            32 tests
PASS  Integration     90 tests
PASS  Browser         37 tests (phone, laptop, offline)
```

First-load JavaScript: 164.3 KB compressed (budget 170 KB). The new screens load as their own chunks.

### Browser QA script (PLAN.md Phase 1)

| Step | Result |
|---|---|
| Add a student with a bad email, then a duplicate URN | API test (field errors returned per field); the form shows them next to the field |
| Import a CSV with good and bad rows | Browser test |
| As a professor, open the people URL directly | Browser test: own students only, no add button; import refused |
| Create a student aged 17 and check the locked features | API test |
| Record a parent letter and check they unlock | API test; the screen is built, not yet covered by a browser test |
| Revoke a grant while the professor is signed in | API test: effective on the professor's next request |

## How it works

- **People without a password yet.** An invited person has no credential until they open the link, so nothing hashes an unusable password and nobody can sign in before then.
- **Invite links.** The worker makes the token, emails it and stores only its SHA-256. The link carries it in the fragment (`/welcome#…`), which browsers never send to a server; the page wipes it from the address bar. It works once, for 7 days; a new invite ends earlier links.
- **Sensitive actions** (grants, the import, a new one-time password) need a passkey or code check from the last 10 minutes; the screen asks for it and then runs the action again.
- **Professors** see themselves and the students of the batches they teach; the query applies this.
- **The privacy notice** is shown before anything else after sign-in, once per notice version.
- **The worker** runs each job inside its college's tenant context and has its own settings, so the API holds no mail credentials. On the PC mail goes to Mailpit; `pnpm dev` runs the worker too.

## Found and fixed during the phase

- **Access checked after input.** The router parsed the request before checking who was asking, so a signed-out request with a bad body got a 400 with field details instead of a 401. Access is now checked first.
- **Invite token lost in development.** React runs state set-up twice in development; the page read and wiped the token in the same step, so the second run found nothing. Found by the browser test.
- **Test isolation.** The integration set-up kept the job queue's schema between runs, and the queue test could receive other tests' jobs. Both fixed.
- **Rate limits that would turn away a class.** Better Auth's default per-IP limits on password changes and codes (3 per 10 seconds) would trip on a college's single IP; raised, with per-person locks doing the protecting.

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| Bounce and complaint webhook | Needs the SES account | Phase 0B |
| Scan of the parent letter | Needs the storage client | Phase 5 |
| Parent letter for core use (tenant setting) | Waits for the lawyer (PRIVACY.md section 11, question 1) | When answered |
| Editing and archiving programmes, batches, semesters, subjects | Creating them is enough to start | Phase 13, or sooner on request |
| The principal's dashboard beyond links to people and programmes | Its content grows with the later journeys | Phases 3 to 11 |
| Password reset by email, and emails telling a person that a passkey was added or the password changed | The email job exists; a forgotten password is covered by the principal's one-time password meanwhile | Phase 13 |
| Default role permissions after a principal edits a role | Nothing edits roles yet; syncing defaults after each migration would put back a removed permission | When role editing is built |

## Not checked

- Real email delivery through SES and inbox placement: Phase 0B.
- The college's own CSV format: no sample yet; the import uses our column names.
- WebKit (iPhone) and real phones: Phase 0B.
- The reviewer's verdict on this phase: see below.

## Deliberate readings of the spec

- **J1.2, "either way, the first sign-in forces a new password".** With a one-time password it does. With an invite link the person chooses their password on the link page, before their first sign-in, so there is nothing left to force. Both satisfy the aim: no one signs in with a password someone else knows.
- **The privacy notice** shown at first sign-in is a short placeholder. When the lawyer-approved notice (PRIVACY.md section 2) lands, `NOTICE_VERSION` goes up and everyone is asked again.

## Review

**First review: FAIL.** Tenant isolation held. Five medium problems and a list of lows, all fixed except where noted:

| # | Finding | Fix |
|---|---|---|
| 1 | A professor saw every batch | Batches are checked with can() and a record-level rule: a professor sees the batches they teach |
| 2 | Re-inviting an active account skipped the 10-minute check (an open principal session could take a student account) | Links work only for people who never set a password; changing an email needs the check; active people get a one-time password |
| 3 | Old invite links survived an email fix or a one-time password | Both end the unused links |
| 4 | SMTP errors (with the address) reached the job queue's table | The worker throws only the error's class and code |
| 5 | A later parent letter undid a student's own switch-off | For a minor, both the parent and the student must allow a purpose; a letter records only what it changes |
| L | Row numbers drifted after blank or multi-line rows; no row cap; a failed send killed the working link; job payloads unchecked; database errors could log emails; the audit entry held whether someone was a minor; status changes unrecorded; no way to take a teacher off a batch; no per-role authorisation matrix; invite claim did not re-check expiry; breach check had no timeout; invites missing from the PII inventory; handlers did not call can() | All fixed, with tests (87 integration tests, including a matrix that tries every guarded route as each role without its permission) |
| L | Role defaults re-synced after edits | Latent until roles can be edited: recorded above |

**Second review: no high or medium problem; eight lows, all fixed:**

| # | Finding | Fix |
|---|---|---|
| N1 | An accept already under way could still use a link ended during it | Ended links expire at their creation time; test |
| N2 | The worker read the address before making the link, so an email fix in between could mail a working link to the old address | The address is read under a lock in the same transaction that makes the link; a send ends only older links, never a newer one |
| N3 | A parent letter that repeated an earlier one left no record | Every letter records every purpose it names, and its audit entry |
| N4 | PRIVACY.md and DATA_MODEL.md still said the newest entry decides | Both describe the rule as built, and the 18th-birthday effect is added to the lawyer's question 4 |
| N5 | The one-teacher-per-batch rule was not recorded | DATA_MODEL: faculty membership is per batch, with an optional main subject |
| N6 | A failed teacher removal showed nothing | The error is shown |
| N7 | Tests did not prove the earlier link survives a failed send, the status history, or a one-time password ending a link | Tests added |
| N8 | The moved email features were not in PLAN.md | Added to Phase 13; the server comment follows |

Two points the reviewer raised for Kishan, decided here as stricter defaults: assigning a teacher to a batch (which opens its students' records) and changing a date of birth (which decides the minor lock) now need the 10-minute check, like grants.

**Third review: one medium and four lows, all fixed:**

| # | Finding | Fix |
|---|---|---|
| P1 | The "add a teacher" form could not pass the new 10-minute check | The form asks for the check and then tries again, like the person sheet |
| P2 | Adding a professor with a batch put them on the batch without the check | Same check there; the add form asks for it |
| P3 | The new checks and the repeated parent letter had no tests | Tests added |
| P4 | SECURITY.md did not list the new checked actions | Listed |
| P5 | An invite email being sent, or still queued, could deliver a working link after a one-time password was issued | The one-time password waits for a send in progress and ends its link, and calls off invite emails still queued; test |

Also decided here: the parent-letter form starts with every purpose off, and the principal ticks what the letter ticks, because each recorded letter now writes an entry for every purpose.

Known and left: a link being accepted at the same instant as an email fix can make the database abort one of the two requests with an error. Either outcome is safe; the person retries.

Not covered by a browser test: the re-check sheet opening from the teacher form (the server rule is tested; the sheet is the one the people screen uses).

**Fourth review:** P1 to P4 confirmed fixed. One low left from P5: an email job that started while a one-time password was being issued could still mail a working link. The worker now re-reads the email's state once it holds the person's row and sends nothing if it was called off; test. The same harmless database abort noted above can also happen between an accept and a one-time password.

**Fifth review: PASS.** The call-off fix confirmed in both lock orders, and no new problem. Noted, not a problem: the race test waits 300 ms for the job to reach the lock; on a very slow machine it would still pass through the earlier status check.
