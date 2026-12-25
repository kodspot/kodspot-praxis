# Whole-project audit, Batch 1 (25 Dec 2026)

Kishan asked on 24 Dec 2026 for a whole-project audit before real students use Praxis more widely. A read-only audit of the code at `1bbcb2e` (44 auditors by area and by kind of risk, each finding checked by a second agent that tried to disprove it, a completeness critic, one ranked list) found no critical problem: nothing reached one college's data from another, and sign-in, permissions and erasure held. It ranked 104 items: 3 high, 47 medium, 54 low.

Batch 1 is the twelve that should not wait for a later release. The ranked list of the rest is kept outside this public repository until each item is fixed; an item is described here once it is.

## Fixed

| Item | What was wrong | Now |
|---|---|---|
| A1 (high) | A course end typed wrong when a batch was made, or students added to such a batch, started their erasure a month later; only the students were warned. | A new batch whose course end already starts the erasure is confirmed first; no student is added, moved or imported into a batch near its erasure (moving one back where they were is still allowed); the principal is told, as a count, the night students are first warned, even if that night stops part way. |
| A14 | After the warning about a course end, the confirm button saved the date warned about, not the one corrected in the field. | It sends the form as it is now; changing a field asks to save again. |
| A2 (high) | A student could take any amount of any ingredient from the store by submitting a sheet; a kg-for-g slip did the same. | A line above 50 times its dish's recipe for the sheet's guests, or above 10 kg, 10 l or 100 pieces a guest, is not taken and waits in "Not counted yet", which asks for the sheet to be returned and corrected. An ingredient not on the recipe has only the per-guest limit. |
| A3 (high) | Resolving a student's ingredient request linked the lines but never counted them in the store. | They are counted at once. |
| A4 | A bunch, a sprig and a pinch were each "one piece", so costs and stock were wrong. | Each is a kind of unit of its own; a store sets a conversion ("10 sprigs to the bunch"). |
| A5 | Stock found by a first count was worth ₹0, and a delivery after the stock went below nothing left a wrong value no count could fix. | A count of stock never received asks what it is worth, and any count may state it; a delivery to stock at or below nothing sets the value at its own price. |
| A6 | A delivery, wastage, a count or an issue for a function was recorded twice when the answer was lost and Save pressed again. | Each sheet sends the id it made when it opened; the same sheet again records nothing more, and again with other items, quantities, prices, store, or a bill's date, supplier or number is refused. Not compared: a count's stated worth and a reason. |
| A10 | URNs differing only in case or spaces made a second account for the same student. | A URN is kept in one form (capitals, no spaces or invisible marks, plain letters); those already kept were put in it unless two would then clash. |
| A11 | "Improve my method" sent classmates' and staff names to the AI provider. | The names of the student's batch mates and of all staff, and each part of them, are replaced before sending (ADR-0007 amendment). |
| A12 | Every release and rollback deleted the containers' logs. | `deploy.sh` keeps a compressed root-only copy first, for 400 days. Still open: a copy off the VM. |
| A13 | A failed migration could print a student's data into the public Actions log. | Its output stays in a root-only file on the VM. |
| A40 | Changing the prospectus number prefix renumbered signed papers, and the print notes changed on reprints. | A function keeps the prefix it was numbered with; an issued version keeps its notes. |

Also: `minimatch` 11.0.10, past a low advisory.

## After the release, once per environment

`stores:recount --host <college>`, then with `--apply` (RUNBOOK section 9): the first run lists what would change and keeps nothing; the second counts every submitted sheet's usage again under the new rules, so a sheet above the limit gives back what it took before the release, and lines resolved from requests before the release are taken. It writes only differences and is audited. A shelf counted since such a practical is marked, to be counted again. Nothing happens where the Stores are off.

## Tests

Each fix has a test that failed on the code before it (A11 and A13 were written with the fix; each was seen failing before the code took effect). Not tested: the principal's notice when a night stops part way (the code sends it from a `finally`, and logs rather than throws if sending fails). Integration: 49 files, 578 passed before the review fixes; browser (academic, stores, functions, people, records, catalogue, phone and laptop): 44 of 44. After both review rounds: see the end.

## Review

Four reviewers, one per group of fixes, each followed by a verifier: 18 findings confirmed (2 medium, 16 low), none refuted, all fixed:

- Stock taken before the release by over-limit sheets, and lines resolved before the release, were not put right: the `stores:recount` command above.
- Telling the keeper to count the shelf for an over-limit sheet would have taken the food twice once the sheet was corrected: it now says to have the sheet returned.
- The limit a guest was too tight for real cooking (milk for khoa, frying oil): now 10 kg, 10 l or 100 pieces.
- A sheet sent again with other values silently kept the first: now refused, and looked up in its own store.
- A worth the screen could not read was silently left out; a worth for an empty shelf was accepted: both refused.
- The principal's notice could be lost if the night stopped part way; a student could not be moved back into their own batch; the URN migration could fail on a URN that would come out empty or too long: fixed.
- Stripping names compiled a pattern for every name in the college on each tap: now only for names the text holds.
- Tests that proved less than they said (the principal's notice, name parts, an old prospectus without notes): strengthened.
- Wording that promised more than the code does (a failed migration, logs kept, logs deleted only at a release): corrected, and old log copies are now deleted by the 15-minute health check.

Round 2 (one reviewer): FAIL, six findings, all fixed: a sheet sent again with a quantity of more than three decimals failed with a server error; the recount had no dry run, no audit entry, and could correct a shelf already counted (now a dry run first, audited, such shelves marked); the per-guest limit missed a slip on small lines such as salt (now also 20 times the recipe); a bill sent again with another date or supplier was not refused; the principal's notice could hide the night's own error (now logged); tests and wording that claimed more than they checked.

Round 3 (one reviewer): FAIL, one medium and two low, all fixed: the dry run held every store's lock for its whole length, which in lab hours would have stalled deliveries and submissions (now one short transaction per team in both modes); a recount stopped part way left no audit entry (now audited in any case, with how far it got); the not-counted list's copy of the recipe limit had no test (added). Also from it: 20 times the recipe would have refused real sheets with deep-frying oil when the recipe lists the oil absorbed, so the multiple is 50 (a slip of kg for g is a thousand).

Round 4 (one reviewer): FAIL, three low, all fixed: the recount's audit entry now says how many of how many teams were done and whether it stopped, and a failure to write it never hides the run's own error; tests added for the limit a guest on an ingredient not on the recipe (onion: 50 kg refused and listed, 30 kg taken) and for a shelf counted since being marked. Writing that test found that "counted since" compared with midnight in the server's zone (UTC), not the college's, so a count made between midnight and 05:30 in India was missed: fixed.

Round 5 (one reviewer): FAIL on one finding, fixed: an assertion that a dry run keeps nothing had been removed by mistake when the recount test was rearranged; it is back.

Round 6 (one reviewer): PASS. No assertion on the branch was removed or loosened compared with main; the one change of behaviour asserted the other way is A40's (a number keeps its prefix).

## Final results (25 Dec 2026, head before merge)

| Layer | Result |
|---|---|
| Type-check, lint, format | clean |
| Unit | 231 passed |
| Integration | 49 files, 579 passed |
| Browser, phone and laptop | academic, stores, functions: 20 of 20 after the review rounds; with people, records and catalogue: 44 of 44 before them |
| Known advisories | none (`pnpm audit`) |
