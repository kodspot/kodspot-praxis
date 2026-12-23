# Phase 23: Functions

Approved by Kishan on 24 Dec 2026 (`docs/phases/PLAN.md`, Phase 23; ADR-0032).

## 23a: the module, who may plan, the prospectus form and the principal's permission

**What.**

- Migration `20261224090000_functions.sql`: `functions` and `function_items`, both tenant tables with the tenant policy; the Chef role for every college there is; two inbox types. Its down step removes all of it.
- Permissions `functions.read`, `functions.manage`, `functions.permit`. The principal holds all three; a professor gets the first two by the principal's "Plan functions" switch on the People page; the new Chef role holds `functions.read` and `catalogue.read`, is staff (second factor), and is never in a batch.
- `apps/api/src/modules/functions.ts`: the switch (`/api/settings/functions`), setup (`/api/functions/setup`: the number's prefix), list (coming, past), one function with its history, make, save, send, decide, withdraw, cancel, copy, and who may be put in charge. Off, every route but the switch answers 404.
- The permission covers date, timings, venue, price, nature and most guests (`changedTerms` in `packages/shared`, unit-tested): a change sends a permitted function back to the principal with the earlier permission standing; put back, it stands again; refused, withdrawn or cancelled, nothing of it is left.
- Screens: Functions in the menu only while it is on; the list by day with where each stands; the form in five cards with every field of the paper; the standing card with what it means and the buttons that apply; history; Setup; a Functions card in Settings with only the switch; Chef in the Add person form.

**Not in 23a, by plan:** dishes picked from the Catalogue with needs and cost (the menu is typed, one dish a line), the team and duties, what a chef or student sees, issued versions and the printed prospectus, closing, the register and reports. The list is by day, not a month grid.

**Evidence (PC, 24 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format, web build | clean |
| Unit, 43 files | 224 passed; new: `packages/shared/src/functions.test.ts` (what needs the principal again; the prospectus number) |
| Integration, all 45 files | 528 passed. The new `apps/api/test/functions.int.test.ts` (11 tests): off until the principal turns it on, and 404 while off (J13.1); a student and a professor without the grant refused, a chef reads an empty list and nothing of people, practicals or sheets, a professor with the grant plans but cannot permit, only a planner is put in charge, a chef never in a batch (J13.2); numbers in turn with the college's prefix, the mobile kept in digits (J13.3); a lab clash refused, back to back allowed, "Book anyway" recorded, a lab and a place in words refused together (J13.4); sent only when complete, the principal told, refused with a reason the planner reads, permitted, the history in order (J13.5); menu, note and fewer guests stay permitted, a new date goes back with the earlier permission standing, put back it stands again, venue, price and more guests go back (J13.6); withdrawn only by the principal with a reason, nothing of the permission left, a refused change ends it too (J13.7); cancelled with a reason and closed to changes, copied without date, permission or ID tick (J13.8); a stale save refused (J13.9); the other college sees and changes nothing, no inbox entry and no audit entry carries the customer's name, address or mobile, and a change's audit entry names its fields (J13.10) |
| Browser, `e2e/functions.spec.ts`, laptop and phone | 2 passed: the switch in Settings, a new draft, what is missing, save, send, permit, a new date back to the principal, permit, withdraw with a reason, the list; the accessibility check on the page, the dialog and the list |

**Not checked:** on dev, and on a real phone. The practical planner does not warn of a function in its lab (the function's form warns of the practical). A function cannot run past midnight.
