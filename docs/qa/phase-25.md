# Phase 25: functions made easy to write

28 Dec 2026. From Kishan's walk-through of the function form. Plan and decisions: `docs/phases/PLAN.md` (Phase 25). Requirements: SPEC J13.8, J13.28 and J13.35 to J13.38. No migration.

## What was asked, and what is there now

| Point | Before | Now |
|---|---|---|
| Dates and times | The browser's own picker, on 18 fields across 8 screens | One calendar and clock in the app's style on all of them; still typed into, with full keyboard use |
| Venue | "Another place (write it below)", with the field beside it on a laptop | "Another place" and "Name of the place"; no wording depends on position |
| Customer | "Name of the booking party" and "Booked by" with no explanation, the same name typed three times | Each says what it is for; "Same as the booking party" fills the contact and the bill; a customer who came before fills the rest |
| Payment, seating, service, nature | Free text | Choose or write; the college's own words come first |
| Guests and price | "At least", "at most"; a wrong number said only on saving | "Number of guests expected", the fewest only for a range; said while typing; the price for everyone is worked out |
| VIPs | No explanation | An example of what to write; no guest list |
| Menu | A wide row a dish, a small × | A menu under its courses, two columns on a laptop; each line has a change and a remove button of full size |
| "For guests: All" | A number box on every line | One sentence says how many lines are for everyone; a line is changed in its own sheet; more than expected is marked; printed "(for 40)" |
| A dish not in the Catalogue | Possible, but shown only after a search | The panel says so from the start; create it, or write it on this menu only, without leaving the form |
| "Or a line in words" | A second box | Part of the same panel, marked "Not in the Catalogue", and can become a dish later |
| Arrangements | Six tall boxes | Only those in use, a button for each other, with earlier texts used for more than one customer |
| Copying | The first customer's details, VIPs and note came along | Asked: the same customer, or another with nothing of the first. Also from "New function" |

Found on the way and fixed: every text area in the app ignored its height, so all were tall; leaving the form lost what was typed without a word; the dish panel drew the whole Catalogue at once and stalled on a very long one; the home page loaded all the Functions wording for five phrases, which took the first load over its 170 KB budget (CI, 28 Dec 2026), so those five moved to the shared wording.

## Tests

| Layer | Result |
|---|---|
| Type-check, lint, format | clean |
| Unit | new: `packages/ui/src/components/pickers.test.ts` (months, leap years) |
| Integration | new in `functions.int.test.ts`: copying for another customer; suggestions never cross customers or colleges; earlier customers for planners only. New in `function-papers.int.test.ts`: "(for 40)" on the paper |
| Browser | `e2e/functions.spec.ts`: the 7 journeys, and a new one for a second booking (pickers by keyboard and by finger, suggestions, leaving, a customer who returns, starting from an earlier function), each with accessibility checks |

## On dev and prod

- PR #125 merged and v0.12.0 checked on live dev, 28 Dec 2026, as professor, principal, chef and student with synthetic data: written from the pickers and suggestions, a returning customer, copied for another customer with nothing of the first, a menu with a line for 40, sent, permitted, issued and printed on one page; laptop, tablet and phone sizes, and the dark theme. A student and a chef are refused the customers (403).
- On prod the same day (Kishan approved): the image checked on dev, no restart, no error logged, no failed job.

## Known limits

- A version issued before this whose menu has a line with its own number of guests is shown as changed: a new version would print that number. Issued versions themselves print unchanged.
- The clock offers minutes by fives; another minute is typed, with a keyboard.
- A function that ends after midnight still needs its end written as the same day (unchanged).
