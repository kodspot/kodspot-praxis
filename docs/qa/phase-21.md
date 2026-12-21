# Phase 21: Stores

Approved by Kishan on 21 Dec 2026 (`docs/phases/PLAN.md`, Phase 21).

## 21a: who cooks a dish together

**Why first.** The stores must count a dish's ingredients once when three students cook it together and three times when each cooks their own. Each student keeps a sheet with the full quantities, so adding up sheets would be wrong; only the kitchen knows who cooked with whom (Kishan, 21 Dec 2026).

**What.**

- `work_records.team_no` (migration `20261221100000_record_teams.sql`, default 1: every sheet so far is in its dish's first team; the column has a constant default, so it rewrites nothing).
- A student picking a dish others are on chooses: together with a team already there, or separately. The professor's places (the dish's team size) still count every student on the dish. An app from before teams joins the first team.
- The live view shows "Team 2" or "Cooking alone" where a dish has more than one student, and the professor changes it (`POST /api/records/:id/team`, `sessions.manage`, of a batch they teach, audited as `record.team_changed`). A team that empties gives its number back.
- Nothing is counted yet: this slice only records who cooked together.

**Evidence (PC, 21 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format | clean |
| Integration, all 41 files | 492 passed; the new test: first team, an older app joins it, cooking alone, the places still full for a fourth, one's own sheet opened again changes nothing, a team that is not there refused (400), the professor moves a student out and back, an emptied number reused, a student refused (403), a professor of another batch (404), the live view's team numbers |
| Browser, `e2e/picking.spec.ts` and `e2e/live.spec.ts`, phone and laptop | 6 passed, with the accessibility check on both new dialogs |

**Not checked:** on dev and on a real phone, after the deploy. A student cannot change their own team after picking; the professor does (as approved).

**Review of 21a, round 1: FAIL, fixed.** (1) and (2) The question "together or separately" depended on the menu the phone held, so a dish picked from the syllabus, or a dish a classmate had just taken, joined the first team without asking. Now the student's app sends `team: 'ask'` and the server answers 409 `choose_team` with the teams (counts only) when others are on the dish; an app from before teams still joins the first team. (3) The move route read the sheet's team before taking the lock: it reads it again under the lock. (4) It now refuses a cancelled practical, as putting a student on a dish does. (5) SECURITY.md's access table has the team's rows. Tests added: the server asking (menu and syllabus dish), two students cooking alone at the same moment, a professor putting a student on a dish alone, another college, a cancelled practical. Integration 493 passed; the browser tests 6 passed.

## 21b: stores, the Stores Manager and the principal's set-up

**What.**

- Tables `stores` and `store_managers`, `labs.store_id`, and the Stores Manager role added to every college already there (migration `20261221110000_stores.sql`, with a down step). Permissions `stores.read` and `stores.manage`; the role holds them with `profile.read`, `catalogue.read` and `rights.raise`, nothing else. The principal holds both and may grant them to a professor.
- A Stores Manager is staff: a second factor, staff session lengths. It can be added on the People page.
- `stores.enabled` (off by default): turning it on makes the main store. Settings has a Stores card: the switch, the stores, and per store its name, its managers (name and email, so two people of one name are told apart) and its labs. The main store cannot be archived; an archived store's labs go back to it.
- Giving someone a store asks for a fresh passkey or code check, like other changes of who may do what. Everything is audited.

**Evidence (PC, 21 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format | clean |
| Integration, all 42 files | 496 passed; `apps/api/test/stores.int.test.ts`: off until turned on, the main store made once, only the principal sets up, a Stores Manager sees the stores but not who manages them and not people, sessions, records or the set-up, a duplicate name refused, only someone who may keep stores can be given one, a lab's store and an archived store's labs, the main store kept in use, another college not found |
| Unit | 210 passed |
| Browser, `e2e/stores.spec.ts` and `e2e/settings.spec.ts`, phone and laptop | 4 passed, with the accessibility check on the card and its sheet; the Stores Manager signs in with a passkey and sees their store as theirs |

**Found while testing:** a college made before this change had no Stores Manager role, so nobody could be added as one there. The migration now adds the role to every college; it is the slice's own migration and has not run anywhere but this PC.

**Not checked:** on dev, after the deploy. There is no Stores screen yet: it comes with the register (21c).

**Review of 21b, round 1: FAIL, fixed.** (1) A manager who was blocked, or whose grant ended, could not be taken off a store: the server checked everyone in the new list, and the sheet had no switch for them. Now only people newly given the store are checked, and the sheet lists such a manager with a switch to take them off. (2) Giving a lab to a store read the store without a lock, so an archive at the same moment could leave a lab on an archived store; the read now holds the store (`for share`). (3) A Stores Manager could be added with a batch, as batch faculty: refused, by the form and by the import. (4) The spec promised a professor could keep stores with the principal's grant, but the People sheet had no switch: it now has "Keep stores" and "See the stores". Tests added: a blocked manager removed and not given a store again, a professor given the grant appears, is given a store and sees it as theirs, a student refused the grant, a Stores Manager with a batch refused.

## 21c: the register

**What.**

- Tables `stock_bills` and `stock_entries` (migration `20261221120000_stock_register.sql`, with a down step); the app role may not update or delete either. `clear_demo_stock()`, for demo:reset in a demo college only.
- `packages/shared/src/stock.ts`: exact integer arithmetic (thousandths of a gram, millilitre or piece; paise), unit conversion, the weighted average, counts, and the friendly display (2.5 kg, 500 ml, 24 pcs).
- Routes: the stock of a store, an ingredient's history, a delivery (one bill, up to 100 lines, each with what was paid), wastage, a count, and a correction. A change takes the store's lock.
- The Stores screen (menu item for whoever may see the stores): a store picker when there are several, a search, "only what has stock", one compact row per ingredient (name, stock, worth); a row opens a sheet with the stock, the history, and, for whoever keeps the store, wastage, a count and undo. "Receive" opens the delivery form: the bill's details once, one compact row per item, a running bill total.

**Evidence (PC, 21 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format | clean |
| Unit, `packages/shared/src/stock.test.ts` | 6 passed: exact quantities, units, the average to the paisa (Kishan's example: 1 kg for ₹50, 500 g used takes ₹25), an empty store, counts, display |
| Integration, all files | 505 passed; `apps/api/test/stock.int.test.ts`: off until turned on; a delivery in kg, ml and dozens kept as g, ml and pieces with what was paid and the bill; a unit of another kind, a future date, another store's keeper, a student and another college refused and nothing recorded; two deliveries at different prices then wastage and counts at the average (3 kg for ₹162, 1 kg spoilt takes ₹54, a count of 1.9 kg, a count of 0 leaves no value); a correction once, never of a correction; the app can neither update nor delete an entry; three wastages at the same moment add up at one average; an archived store refuses changes |
| Browser, `e2e/stores.spec.ts`, phone and laptop | 4 passed: a Stores Manager receives a bill of two items (₹430 total), sees 2 kg worth ₹110 and 500 ml, records 500 g wastage (1.5 kg worth ₹82.50), undoes it; accessibility checked on the list, the delivery form and the item sheet |

**Found while testing:** the accessibility check found the rows' spoken name ("Open Atta") was not what they show; the row's own text is its name now.

**Not checked:** on dev, after the deploy. A unit such as a bunch is counted as pieces: mixing "bunch" and "pc" for one ingredient would add them as equal, so a store should keep one unit per such ingredient. The practicals' usage comes in 21d.

**Review of 21c, round 1: FAIL, fixed.** (1) Undoing a delivery after stock had gone out took back exactly what was paid, though what went out had been valued with it in the average: the stock's value could end below zero and stay wrong. An entry is now undone only while nothing has left or been counted since (`moved_since`); after that a count puts the stock right. (2) Changing an ingredient's unit to another kind (kg to pieces), or its kind, would have made recorded grams read as pieces: refused once any store has stock of it (`in_stock`); a unit of the same kind (kg to g) is still fine. (3) Whether the store is in use and the person still keeps it was checked before the store's lock: every write now checks again under the lock, so an archive or a change of keepers at the same moment wins. Tests added for (1) and (2); 31 passed with the catalogue's.

**Review of 21c, round 2: FAIL, fixed.** The three fixes held. One narrow race remained: a change of an ingredient's unit to another kind at the same moment as the very first delivery of it could both succeed. Now the catalogue holds the ingredient's row while it checks for stock, and each delivery or adjustment reads the ingredient's unit kind again under the store's lock and holds it: whichever comes second sees the other. Integration 507 passed, unit 216.

**Review of 21c, round 3: FAIL, fixed.** Holding the ingredient's row with a plain share lock could deadlock with a catalogue import (one transaction that updates many ingredients). It is now a key-share lock, which clashes only with the catalogue's change of unit kind, and a delivery takes its ingredients in one order. Stock and catalogue tests 31 passed.

**CI, schema check: FAIL, fixed.** The committed `schema.sql` and `types.ts` of 21c held 21d's conversions table: they had been dumped from the PC's database while it held the next slice's migration. CI's check (a fresh database from this branch's migrations, compared with the committed files) caught it. They are now dumped from the database at exactly this branch's migrations. No real database was affected.

## 21d: what the practicals used

**What.**

- Migration `20261221130000_stock_usage.sql`: `used` entries name the session, dish and team and no person; `ingredient_conversions`.
- `apps/api/src/stock-usage.ts`: a team's usage worked out again (median of its submitted sheets per ingredient, in base units, with conversions), and the difference recorded as one `used` entry at the weighted average, under the locks of every store involved, in one order. It runs after a submission is saved, in its own transaction: a problem with the stores is logged and never undoes a student's submission.
- Hooks: submit; the professor's move of a student (both teams).
- Routes: `GET /api/stores/:id/uncounted` (counts, no names), `GET` and `PUT /api/ingredients/:id/conversions` (the latter counts the waiting lines at once, audited). Usage cannot be undone by hand.
- The Stores screen: "Not counted yet" with a conversion form and a suggested weight; usage rows read "21 Dec 2026, Chapati, team 1".

**Evidence (PC, 21 Dec 2026).**

| Check | Result |
|---|---|
| Type-check, lint, format | clean |
| Unit | 218 passed; median and suggested weights added to `stock.test.ts` |
| Integration, all files | 512 passed; `apps/api/test/usage.int.test.ts` through the real flow (pick, write, submit, return, move): a team of two with 500 g and 600 g uses 550 g, worth ₹27.50 at 5 paise a gram; a student cooking alone 400 g apart; a returned sheet resubmitted with 700 g makes the team 600 g; moving the lone student into the team makes it 500 g and the empty team 0; 2 onions by the piece wait, are listed with the usual 100 g, a student may not set it, the Stores Manager sets it and 200 g is counted at once; the history names the dish and team and no person; no student's id or email in anything the stores read; usage not undone by hand |

**Not checked:** the "Not counted yet" form in a browser (the stores browser tests cover the screen around it); on dev after the deploy. A returned sheet's usage stays until the team's next submission.

**Review of 21d, round 1: FAIL, fixed.** (1) demo:reset would have failed once a demo college had usage or a conversion: the register is now cleared before sessions and dishes go, and conversions before ingredients (the demo reset test now holds a delivery, a practical's usage and a conversion). (2) Setting a conversion, or resubmitting an old sheet, could count practicals cooked before the stores were turned on: the day they are turned on is kept (`stores.counted_from`) and nothing before it is counted, listed or recounted. (3) A lab given another store moved its past usage: a team keeps the store its food came from, and a new team of a practical uses the store the practical already drew from. (4) Two syncs of one team could both post: a team lock is taken first. (5) The Stores screen promised that approving a typed-in ingredient would count it, which is not so: it now says such lines are not counted. A failed sync is tried three times before it is logged. Tests added for (1) to (3); integration 514, unit 218, browser 4 passed.

## 21e: low stock, coming practicals, the home card, and the price a sheet starts with

**What.**

- `store_items` (migration `20261221140000_store_minimums.sql`): the least to keep per store and ingredient; the stock list says `low`; `PUT /api/stores/:id/stock/:ingredientId/minimum`.
- `GET /api/stores/:id/upcoming`: the practicals of the next 7 days drawing from the store, and the estimated need per ingredient (each dish once, scaled to the practical's pax, conversions applied), with what is in stock.
- `costing.default_rate` (`catalogue`, `store`, `none`), set by the principal in Settings → Stores. A new sheet's lines start with the Catalogue's rate (as before), the store's last purchase as a price for 1 kg, 1 l or 1 piece (the Catalogue's where it paid nothing), or no price.
- The Stores screen: a "Low" mark and "Only what is low"; the minimum in an ingredient's sheet; "Coming practicals, next 7 days", open when something may run short. Home: a Stores card with how many are low; a Stores Manager's home no longer asks for the day's practicals, which it may not read.
- A college that turned the stores on before `stores.counted_from` existed counts from the day its main store was made (review of 21d).

**Evidence (PC, 21 Dec 2026).** `usage.int.test.ts` adds: a minimum only a keeper sets, refused in a unit of another kind, low above the stock and not below, removed; tomorrow's practical estimated at its pax (Chapati, 500 g for 4, at 40 pax: 5 kg) with no student in the answer, and a student refused; the three starting prices on a new sheet (none in the Catalogue; ₹50 a kilo, as 1000 g, from the store's ₹500 for 10 kg; none), and only the principal chooses. Browser: the minimum marks atta "Low"; the setting shows in Settings → Stores.

**Review of 21e, round 1: FAIL, fixed.** (1) demo:reset did not remove minimums, so a demo college with one could not be reset: removed before ingredients, and the demo reset test now holds one. (2) A change of the stores' switch alone, an older screen, or a test cleanup set the principal's starting-price choice back to the Catalogue's: the choice is now written only when sent, and the card sends it only when changed (tested). (3) A recipe line in pieces of something kept by weight with no conversion was left out of the estimate quietly, so it could say "Enough in stock": such ingredients are now named as not in the estimate (tested). (4) "The next 7 days" covered 8: now today and the 6 after. (5) SPEC J3.11 said a Stores Manager never sees batches, while J3.14 shows batch names: J3.11 now says what Kishan decided.

## Release

**v0.8.0 on prod (22 Dec 2026, 06:57 India time, before classes; Kishan approved in GitHub; Deploy run 50747101204).** Tag on commit 4835198 (21a to 21e, and 20c and 20d). Dev had run that commit, with each of the five migrations applied by the migration runner as its slice merged. On prod the deploy took its backup, then logged "Applied: 20261221100000_record_teams.sql, 20261221110000_stores.sql, 20261221120000_stock_register.sql, 20261221130000_stock_usage.sql, 20261221140000_store_minimums.sql" and "prod runs …sha256:a0247caaef72…", the image dev ran; `/readyz` 200 and that digest at `/version` on praxis-kle and praxis-demo. This release also brings to prod the deploy that returns to the version before when the new one does not start (20c).

Stores is off on prod until a principal turns it on (Settings → Stores).

## 21f: Stores in the demo college

Asked by Kishan on 22 Dec 2026, to show Stores at praxis-demo. `demo:fill` now fills the main store after the practicals: the stores on (counted from before the first practical) and students' sheets starting with what the store paid; a delivery 12 days ago of every ingredient the held practicals list, about twice as much, at the demo catalogue's prices (₹40 a pack for one without a rate); what the held practicals used, worked out team by team by the app's own counting; 500 g of tomatoes wasted today; a second, dearer delivery of onions and potatoes today; three of the most used items with a minimum above their stock, so they show low. The combined practical, a draft, moved from 7 to 5 days ahead, so it is in the 7-day estimate. demo:reset removes it all.

**Evidence (PC, 22 Dec 2026).** `demo-fill.int.test.ts`: the report counts the deliveries, the usage entries and 3 low items; the register holds those and 1 wastage; no ingredient's stock or value is below zero (this check found an ingredient with no catalogue rate left undelivered and below zero, now delivered); the settings are on and "store"; the reset removes every stock entry. Integration 517, unit 219, type-check, lint, format clean.

**v0.8.1 on prod and the demo college refreshed (22 Dec 2026, 11:01 to 11:20 India time; Kishan approved the release in GitHub and the refresh in the chat; Deploy run 50785599537).** Tag on commit 2b6e613 (21f), after dev ran it. Prod: "No new migration.", the image dev ran (`sha256:fced4256121f…`), `/readyz` 200 on praxis-kle and praxis-demo. The demo college only, as on 14 Dec 2026: a full backup of prod (`20261221-110147F`), a dry run, then `demo:reset --confirm` and `demo:fill` with Kishan's two demo addresses: "Filled: 26 students, 11 dishes, 6 activities, 3 practicals, 46 records, 37 photos." Checked after, by counts: 5 real accounts kept with their 2 passkeys; practicals on 11 and 18 Dec (held) and 26 Dec (draft); Stores on, counted from 7 Dec, sheets starting with the store's price; 48 deliveries, 103 usage entries and 1 wastage in the main store, no ingredient below zero, 3 minimums; no stock entry in any other college, and the other college's people untouched.

## 22a: one style for every dropdown, and the Unit list in Stores

Asked by Kishan on 22 Dec 2026, with screenshots: the Unit list of "Receive a delivery" did not open, and the dropdowns still showed the browser's own picker (its blue highlight in the Practical planner).

**Why the Unit list did not open.** A line's units follow its ingredient's kind (kg and g for weight, l and ml for volume, pieces), so before an ingredient is picked the list had nothing in it and the browser showed an empty box. It now says "Pick the item first" and opens once the item is chosen.

**What.** `SelectField` (`packages/ui/src/components/select.tsx`) is now Base UI Select: the app's own glass popup with a tick on the chosen item, the same on phone and laptop, keyboard and screen reader as before. Same props, so all of its uses change at once, and the sample screens' theme picker uses it too. As the native select did, a list left to itself shows its first item, so forms that read it get a value; a list with a placeholder shows none until one is picked; a list with nothing to choose from is disabled. It is a module of its own, so its popup code loads only with the screens that have a list: the first load stays at 76.3 KB of script (75.8 KB before; 111 KB when it sat beside TextField). This replaces the decision to use the phone's own picker (DESIGN_SYSTEM.md, Select). Browser tests pick with `choose()` and read a list's items with `expectOptions()` (`e2e/support.ts`), in place of `selectOption` and `<option>`, which exist only on a native select; one check of a list's value now checks the choice it shows. No assertion was removed.

**Evidence (PC, 22 Dec 2026).** Type-check, lint, format clean; unit 219, integration 517. Browser: the full run, then each failing spec again until the failures that stayed were understood. Stores, academic, sessions, courses, catalogue, navigation, performance and the six theme pages pass on phone and laptop. Two fail on this PC and are not this change: the phone-change test also fails on main here, and the rights test fails once the local test college holds more than 200 rights requests (see below); CI runs on a fresh database.

**Found, not fixed here.** The principal's rights list holds at most 200, open first, then answered by due date, oldest first. A request answered when there are more than 200 drops off the list, and its sheet closes before "Done. The person is told." shows. It needs more than 200 requests in one college, so it is far off for a college, but it is real; a separate fix with its own failing test.

**Review of 22a, round 1: FAIL, fixed.** (1) Base UI counts an item whose value is empty as nothing chosen, so "No course yet", "No unit", "All", "Choose later" and the like showed a blank box: the shown words now come from the list's own items. (2) Clearing the Add-a-person form after a save left its lists on the last choice, so the next person would quietly get the same batch: a list now goes back to its default when its form is reset. Each with a browser check that failed first (the dish sheet shows "No course yet"; after adding a student the batch is back to "Choose later"); 4 passed, phone and laptop.

**v0.8.2 on prod (21 Dec 2026, 21:15 India time, after the last lab; Kishan checked 22a on dev and approved the release in GitHub; Deploy run 50836253268).** Tag on commit 9a44b1d (22a), after dev ran it. Prod: "No new migration.", the image dev runs (`sha256:27899da27bbc…`), `/readyz` 200 and that digest at `/version` on praxis-kle and praxis-demo.

**After the release: one browser check made exact.** CI on the release note failed once in the attendance test: just after saving a correction to "Late", the closing sheet's list still held "Late", so a page-wide look for the word found two. It now looks in the roster (the page's main area). The app was right; a locator change only, no assertion weakened. 4 runs passed, phone and laptop.
