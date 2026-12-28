# Phase 26: banquet orders, and three decisions (28 Dec 2026)

Kishan's answers after v0.12.0. No migration.

| Decision | What changed |
|---|---|
| Functions is called "Banquet orders" | Every text a person reads: the menu, home page, screens, Settings, People, Stores, notices, printed register, records and reports, and file names. The code, tables, permission keys and web address (`/functions`) keep "function", so old links and notices still open. The fields copied from the college's paper keep their names ("Nature of the function", "Date of the function") |
| The principal resets a lost second step | People, the person's page, "Reset their second step" (SPEC J1.19, SECURITY.md section 3). Never one's own, never another principal's |
| A warning email that can never be delivered | One more round of 30 days, then the records are erased; the warnings in the app stand alone (PRIVACY.md section 7) |
| `main` is protected | Ruleset "Protect main" (ADR-0016 amendment): pull request, ten checks, no force-push, no deletion |
| A customer's contact | Kept for now; the college answers PRIVACY.md question 17 |

## Tests

| Layer | Result |
|---|---|
| Type-check, lint, format | clean |
| Unit | 256 passed |
| Integration (people, removal, retention, email, functions, sessions, bundle) | 208 passed. New: the reset ends only that person's second step and sessions, tells them and is audited; a professor cannot do it; refused for oneself, another principal and another college; an address that takes no email gets two rounds of warnings, then the erasure; a warning given for an earlier course end is not one of them (review) |
| Browser | `functions.spec.ts` and `people.spec.ts`; new: a professor with a new phone is let back in and sets up a new second step |

## On dev and prod

- PR #126, reviewed twice (the first review found that a warning given for an earlier course end counted as a round; fixed with a test). v0.13.0 checked on live dev, 28 Dec 2026, with synthetic data: a banquet order from draft to printed prospectus; no "function" left on six of the principal's screens but the paper's own fields; a chef's second step reset, signed out, back in with the password and a new passkey.
- On prod the same day (Kishan approved): the image checked on dev, healthy, no restart, no error logged, no failed job.
- Not checked: the reset email in a real inbox, real phones.

## After v0.13.0: the page that jumped at each save

CI's iPhone test missed a button twice (`records.spec.ts`). The trace showed a real fault, older than this phase: every autosave of a sheet passes through the phone's outbox, so the banner "Sending what waited on this phone… 1 change" came and went, moving the page 40 px under the student's finger. No work was lost.

Online, the banner no longer counts what the open sheet is saving by itself; the sheet's own save line says it. A submit that waits, other sheets, and everything while offline are said as before (`apps/web/src/offline/sync.ts`; the unit test failed first). The reviewer found that a waiting submit must stay in the banner; corrected, with a test.

- Live dev, a test student on a phone-size screen, three saves, the same check before and after: the page moved 40 px and the banner showed; now it does not move and the banner does not show. A change made offline was said, and sent once back online.
- v0.13.1 on prod, 28 Dec 2026 (Kishan approved): the image checked on dev, both colleges answer, healthy, no restart, no error logged, no failed job, no migration (68). Row-level security is forced on every table with a college's data, the backup was taken before the release, and its log is being archived.
- Not checked: a real iPhone, and prod while signed in.

## Known limits

- Notices already in someone's inbox keep the word "function".
- After a reset, the account stands on its password alone until the person sets up a new second step: the page tells the principal to do it only when sure who is asking.
