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

**Review round 1 (FAIL, 7 findings), all fixed.**
1. "Use suggested" never made a line follow the pax again: the server kept "changed by hand" for ever, and the suggestion showed in the line's current unit. Now the line carries an explicit `followPax` intent (sent once), the server clears the mark and puts back the recipe's unit, and lines keep that unit (`base_unit_id`, migration `20261214090000_line_base_unit`, backfilled without losing data). Integration test written first and seen failing without the fix; an e2e step takes the suggestion back and checks the line then follows the pax.
2. An editor left open while a save answer arrived could write old values over another phone's change: the editor now keeps the line as it opened it and hands back only the fields the student changed.
3. Leaving the record with changes in an open editor lost them silently: the leave guard and the browser's close warning now count them.
4. A moved or rescaled row could say "Saved" while only on this phone: such rows are marked until the server answers; a refused line fixed in the editor no longer keeps its old refusal.
5. The Move buttons' names did not contain their visible text (WCAG 2.5.3): named by what they show.
6. Remove and discard confirmations were silent to screen readers: focus goes to the safe answer, which reads the question.
7. The editor neither limited nor explained a too-long name or mise en place: limits of 120 and 200 characters, and the server's refusal shows against the field.

**Tests run after round 1.** Unit 172 passed; integration 380 passed (21 in records); browser (local, Chromium): records (phone, laptop), offline-records, two-phones, performance: 11 passed.

**Review round 2 (FAIL, 2 findings from the round-1 fix), both fixed.**
1. After a pax change the rescaled rows stayed "Not saved yet" (a pax change saves only the header, so no table answer cleared them): a rescaled row's state now follows the pax save itself, and an e2e step checks row 1 says "Saved" once the sheet does.
2. A row moved during a save took the answer's newer version while keeping its own older values, so the next save could overwrite another phone's edit: a row moved or rescaled here but not edited keeps the version it was sent with, so the server keeps the other edit and takes only the order (unit tests in `record-lines.test.ts`).

**Tests run after round 2.** Unit (record lines) 14 passed; browser records, offline-records, two-phones, performance: 11 passed.
