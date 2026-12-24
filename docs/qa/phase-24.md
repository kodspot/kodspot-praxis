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
