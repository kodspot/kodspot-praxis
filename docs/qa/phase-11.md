# Phase 11 report: the showcase (J11)

5 Dec 2026. Branch `phase-11-showcase`. Synthetic data only.

## Result

On a reviewed record, the professor of its batch, or the principal, can add it to the showcase with an optional caption: up to 3 records of a dish from a batch (a college setting). A student of another batch, opening their own record of that dish, sees the picks in a strip at the top: the photos, the caption and the batch they came from. The student who cooked a picked dish is named only while they have agreed to it in their privacy choices; that is read each time, so withdrawing hides the name at once. Erasing a picked record removes the pick. The rest of a picked record stays closed: its own address and its photos' usual address answer "not found" to other students, and a pick serves only its own record's photos.

| J11 criterion (SPEC.md) | Evidence |
|---|---|
| J11.1 A professor or the principal picks top records (default up to 3) for a dish from a past batch | API: the batch's professor picks three and the fourth is refused; another batch's professor and students cannot; a record nobody reviewed cannot be picked; the principal removes and picks; picks, removals and caption changes audited. Browser: the professor picks from the review screen and the principal from the record's own page; the fourth "full" with the button off |
| J11.2 Students doing that dish later see the picks on the lab screen: photos and an optional caption | API: another batch's student sees the three, with photos and caption; the batch's own students see none. Browser: the strip on a later student's record of the dish |
| J11.3 The name only with that student's recorded consent | API and browser: unnamed until the student agrees, then named |
| J11.4 Withdrawing consent hides the name at once; erasing the source record removes the pick | API: named, then unnamed on the next look after withdrawing; the record deleted, its pick gone. Browser: the name goes on reload after withdrawing |
| J11.5 Students see only the photos and caption, never the rest of the record | API: the record and `/api/media/:id` answer 404; the showcase photo route serves the pick's photos and refuses another record's. Browser: the record's address shows "no such record" |

## Evidence

`pnpm test:all` on 5 Dec 2026, after review round 1 (an earlier run failed Format on one file, which was formatted):

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            79 tests
PASS  Integration    229 tests
PASS  Browser         63 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 168.8 KB compressed (budget 170 KB).

The browser test caught an accessibility problem before review: on a phone the strip scrolls sideways and could not be reached by keyboard. It is now focusable, with a label and a focus ring.

### Browser QA script (PLAN.md Phase 11)

| Step | Result |
|---|---|
| Pick four dishes where three are allowed | Browser test (the fourth is refused) and API test |
| Withdraw name consent and reload the lab screen | Browser test (the name is gone) |
| Open a showcased record's URL as another student | Browser test ("no such record") and API test |

## How it works

- **Data** (migration `20261205180000_showcase`): `showcase_picks`, one per record, deleted with it; permission `showcase.pick` (principal, professors) with a resource rule for the professor's batches; setting `showcase.picks_per_dish` (3).
- **API** (`apps/api/src/modules/showcase.ts`): pick, caption, remove (under a per-dish, per-batch lock); the dish's showcase for other batches; the pick's photos.
- **Web**: the card on the professor's review screen; the strip on the student's record (`apps/web/src/showcase.tsx`).

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| Who sees a batch's picks | Every other batch's students cooking that dish (and staff); the batch's own students do not, as they cook it alongside | Only later batches, by start year |
| How many | 3 per dish per batch (a setting, no screen yet) | A settings screen field (Phase 13, with the attendance settings) |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| A settings screen field for the number of picks | The default works | Phase 13, with the other settings screens |
| Erasing a record through the app | Erasure itself is Phase 12; the cascade is in place and tested | Phase 12 |

## Not checked

- The strip on real phones (sideways scroll, image sizes): Phase 0B.

## Review

### Round 1: FAIL, 7 findings, all fixed

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | The viewing routes did not call `can()`, and the photo route did not leave out the viewer's own batch | A `showcase.read` permission (students, the principal) with a resource rule on the pick's batch, checked by the list and the photo route | API: a student of the pick's own batch gets 404 from the photo route. Failed first |
| 2 | The principal had no screen to pick from (the review screen is for reviewers) | The card also on a reviewed record's read-only page, for anyone who may pick | Browser: the principal picks from the record's page |
| 3 | The caption could name the student without their consent, and the hint suggested names were handled | The hint says not to name the student; PRIVACY.md says the caption must not identify them | Screen text; PRIVACY.md |
| 4 | A blocked or leaving student with consent on was still named | Named only while active | API: blocked, unnamed; active again, named. Failed first |
| 5 | The card showed "loading" on an error, with no way to retry | An error state with retry, online or offline wording | Screen |
| 6 | Pick places grew with each removal and addition until an insert failed | The lowest free place is used | API: a removed pick's place is taken again. Failed first |
| 7 | A removal and its audit entry were not one transaction, and the entry did not say what was removed | One transaction; the entry keeps the pick and its caption | API: the removal's entry has them. Failed first |

Professors were not given `showcase.read`: SPEC says a professor sees only their own batches, and they pick from those.

### Round 2: PASS

All seven round-1 findings were confirmed fixed, with nothing new. The reviewer noted that existing colleges get `showcase.read` on migrate (`syncSystemRoles`), and that a professor's pages get a 403 for the strip and show nothing, as intended.
