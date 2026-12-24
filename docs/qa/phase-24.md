# Phase 24: a function's menu and the stores

24 Dec 2026. From Kishan's check of v0.9.1 on prod: the function menu was typed by hand, and the link to dishes, recipes, ingredients and the Stores was thinner than the work needs. Plan and decisions: `docs/phases/PLAN.md` (Phase 24), ADR-0032 (amendment). Requirements: SPEC J13.27 to J13.34.

## What was there, and what was not

| Outcome asked for | Before | Now |
|---|---|---|
| A menu from existing dishes, courses and recipes | A text box. A line that happened to match a dish's name was linked, unseen | Dishes are chosen course by course with the practical planner's own panel; each line shows whether it has a recipe; a line keeps its dish and course |
| Ingredient needs for the menu and the guests | Worked, for linked lines, at the most guests expected | The same, and a line may be cooked for some of the guests ("for 30") |
| Missing recipes, new dishes, custom lines | Listed after saving as "not in the Catalogue" | A new dish is made by name from the panel; its recipe opens from its badge; a line in words is marked as such and said not to be in the estimate |
| Professor, chef and Stores Manager working together | The kitchen was told of a menu change; the stores were told nothing | Those who keep a store are told when a function is permitted, when its menu or guests change, and when it is off |
| Needs against stock, giving out, consumption | The stores read the needs as a sentence. No stock beside it, nothing given out | Needs, what the store has, and what it gave out, in one table; short items marked; "Give out" and "Take back" write the store's register |
| Menu and guest changes | Needs were worked out again on each read | The same; the stores are told, and the table shows what is still to give out |
| The prospectus and reports | The menu as a plain list | The menu under its courses on the paper; the register shows what the stores gave out for each function |

## What changed

- One migration, `20261225090000_function_menu_stores.sql`: `function_items.course_id`, `function_items.pax`; `stock_entries.function_id` and the kinds `issued` and `returned`.
- API: a menu line is a dish, a course and a guest count, or words (`functions.ts`); needs follow each line's guests (`function-team.ts`); `POST /api/stores/:id/issues` (`stock.ts`); the stores' view with stock and what was given out, and the register's "From stores" (`function-records.ts`); the paper's menu by course (`function-papers.ts`, `documents.typ`).
- Web: `function-menu.tsx` (the editor, reusing the planner's `DishPanel` and the Catalogue's `DishSheet`), `function-stores.tsx` (the stores' table and the give-out sheet).
- Nothing changed for practicals, sheets, attendance or the journal. A function written before this keeps its menu as it was; a version issued before this prints unchanged.

## Tests

| Layer | Result |
|---|---|
| Type-check, lint, format | clean |
| Unit (`pnpm test`) | 43 files, 229 passed |
| Integration (`pnpm test:int`) | 49 files, 565 passed. New: `function-menu-stores.int.test.ts`, 8 tests |
| Browser, phone and laptop: `functions.spec.ts`, `stores.spec.ts`, `planner.spec.ts` | 18 of 18 passed. New: "a menu is chosen from the Catalogue and a store gives out what it needs" |

What the new integration tests prove: a chosen dish takes the Catalogue's name and its own course; the menu reads in the courses' order; a line's guest count scales its recipe (500 g for 10 of 20, not 1 kg); a dish or course of another college is refused and nothing of that save is kept; a typed name is still linked; the copy of a function keeps course and guests; the stores are told on permission, on a change and on a withdrawal, never with the customer's name; nothing is given out before permission or after it ends; only whoever keeps the store gives out; an issue leaves at the weighted average (1.2 kg at ₹100 a kg is ₹120); a return is never more than is out and comes back at what it went out for; everything back leaves the function at ₹0 and the stock at its first value; an undone issue is not counted; the register shows the figure; another college's function is 404.

The one changed assertion: `function-records.int.test.ts` expected exactly one function in the stores' view. The view now also shows the last week's (so what comes back can be taken in), so the test asserts the coming one is there, marked not held, and that every one shown is inside the window.

Local only: on this PC the shared test college holds thousands of leftover ingredients, and the Stores page takes more than 5 seconds to draw again after an entry. The new browser test waits up to 30 seconds for its two confirmation lines; the assertions are unchanged. CI starts from an empty database.

## Not checked

- A printed prospectus with course headings, on paper (Kishan checks printed copies).
- The give-out sheet with a real store's stock and a real menu of 20 to 30 dishes.
- The notices to the stores as a push on a phone.
- The Stores page's speed with a real college's Catalogue (a few hundred ingredients, not thousands).

## Review

See the end of this file.

### Round 1: FAIL (24 Dec 2026), six findings, all fixed

1. A menu saved again in the order it was read (course order) counted as a change, when its lines had been added in another order: the team, the kitchen and the stores would have been told of a change that was none. Fixed: two menus are compared as they are shown, course by course. Test: "is no change of menu when its lines were added out of the courses' order".
2. The first save of a function written on v0.9.1 gave its linked lines their dish's course, and that too counted as a change. Fixed in the same comparison (the course a line has, or its dish gives it). Test: "is no change of menu when a line written before courses takes its dish's course".
3. A function refused, withdrawn or cancelled with stock still out left the stores' list, so the screen could not take the stock back. Fixed: it stays listed for the store that has something out for it, marked "Not permitted: take back what is out", with no "Give out"; it leaves the list once everything is back. Tested.
4. The store id on the stores' view was not checked. Fixed: a store that does not exist, or an archived one for anyone but the principal, is 404, as on the stock list. Tested.
5. The changed assertion no longer proved that an unpermitted function is left out. Added: a draft in the same days is not listed.
6. On the paper, lines with no course followed the last course with no gap. Fixed: they stand apart.

The two menu tests were written with their fix, not seen failing first.

### Round 2: FAIL (24 Dec 2026), the six fixes confirmed, two findings, both fixed

1. SPEC J13.27 and the access table in SECURITY.md still said the stores read only functions whose permission stands or that were held. Both now say that a function that is off, or outside the days shown, stays listed for the store that has something out for it.
2. That listing held only inside the two weeks shown: a permitted function moved a month ahead after stock was given out had no "Take back". Fixed: stock still out lists the function whenever it is. Test, seen failing first: "keeps a function with stock out in the store's list when it moves far ahead".

### Round 3: PASS (24 Dec 2026)

No problems found in the change since round 2. Noted, not a finding: a function outside the days shown that is still permitted has no badge, only its date, and "Give out" stays available for it, as the rule for giving out follows the permission and not the date.

## The check on live dev (24 Dec 2026, build of `2f1fe0d`, Deploy #111)

As the check-only principal of the fictional college, by the API and on a phone-sized screen: 24 of 24 passed.

- The fictional college's 16 dishes have no course, so the check made one synthetic dish with a recipe and a course ("Check ghee rice be6e") and its ingredient.
- A function made with that dish for 10 of 20 guests and a line in words: the line took the Catalogue's name and course; needs 500 g; nothing given out.
- Giving out before permission: refused (409). After the principal permitted it: the stores' list shows the need (500 g), the stock (0 g) and "short"; the answer holds no customer.
- 100 g given out, shown as out; 150 g back refused ("Only 100 g … is out"); 100 g back taken; the function's cost back to ₹0; the register carries the figure.
- On the phone: the menu editor shows the dish and the line in words, the dish panel opens, the stores panel offers "Give out" and "Take back".
- The prospectus prints with "RICE AND BIRYANI" above the dish. Read by eye: the line in words follows with only a small gap, so on paper it can still be read as part of the course above. Left as it is; a rule or a "Others" heading would make it plain if the college wants it.
- A function made on v0.9.1 reads with its menu, and its issued version 1 still prints.

Left on dev: the synthetic dish and ingredient, one cancelled function ("Check lunch 24 be6e"), and an issue and a return of 100 g in the main store's register that cancel out.
