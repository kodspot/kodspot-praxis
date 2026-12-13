# Phase 15: Practicals by course, picking, recipes and costing

Approved by Kishan on 14 Dec 2026 (`docs/phases/PLAN.md`, Phase 15). Evidence per slice, newest last.

## 15a: iPhone fields and the ingredient table

**What changed.**
- The iPhone overlap Kishan sent on 11 Dec: a field inside a grid could not shrink below its content (grid items default to `min-width: auto`), and iOS Safari gives date and time inputs a width of their own. Every field in `packages/ui` may now shrink, date and time inputs fill their box, and on a phone the sheet's date and pax stepper each take a whole row.
- The ingredient cards became a table (SPEC J4.10): one row per ingredient with its number, name, mise en place and quantity. A tap opens an editor (a bottom sheet on a phone, a dialog on a laptop); nothing changes until Save, closing with changes asks first, and remove asks too. Each row says Saved, Not saved yet, Saving, On this phone, or Not saved with the reason. A known ingredient fills its unit. "Use suggested" puts back the recipe's quantity, which then follows the pax; a line changed by hand shows "Changed by you · suggested …".
- Saving is unchanged underneath (ADR-0004): the editor hands the finished line to the record's own save, which sends within 2 s.
- The editor checks a quantity's range and unit before Save, so a line the table would hold back can no longer be made from the screen.

**Tests run.**
- `pnpm typecheck`, `pnpm lint`: clean.
- Unit: `record-lines.test.ts`, 8 passed (row state added).
- Browser, local stack, Chromium: `records.spec.ts` (phone and laptop), `two-phones.spec.ts`, `offline-records.spec.ts`, `performance.spec.ts` (the editor answers within 200 ms with 60 lines on a 4x slowed phone): all passed. Every assertion kept; the specs now reach the lines through the table (`e2e/ingredient-table.ts`). The offline spec now proves the editor refuses a quantity without a unit, where it used to make the table hold one back.
- An axe check with the editor open found that a row's label hid its visible text (WCAG 2.5.3); fixed by naming each row by its own text.
- Looked at, not only tested: screenshots in Chromium at 1280 px and in WebKit as an iPhone 13. Two faults were found and fixed: the "changed by you" note squeezed the name on a phone (it now sits on the row's bottom line), and WebKit painted rows blank after a scroll because of `content-visibility` (removed; the 60-line speed test still passes).

**Not checked.** A real iPhone and Android (WebKit on Windows is close to Safari, not the same).
