# Phase 4 report: record auto-fill and editing (J4)

5 Dec 2026. Branch `phase-4-records`. Synthetic data only. Online only, as planned; offline comes in Phase 5.

## Result

A student opens a dish from today's session on the home screen and gets a filled sheet: the header and every ingredient line copied from the catalogue, with the next sheet number. They change pax and the quantities rescale, except lines they changed by hand, which keep their value and are marked. They change quantities, units and mise en place, swap, add, remove and reorder lines, and write the method and notes. Every change saves itself and the screen says whether it reached the server. An ingredient the catalogue lacks is typed in and becomes a request; whoever may edit the catalogue adds it, points it at an item already there, or turns it down, and the waiting lines link to it. The screen stays awake while the editor is open. Only the record's student changes it; the professors who teach the batch and the principal read it.

| J4 criterion (SPEC.md) | Evidence |
|---|---|
| J4.1 Opening a dish makes a record with the header filled and the lines copied | API: header (pax, cooking time, date, semester from the term), lines in order, sheet number 1; opening again finds the same record, and two opens at once still make one. Browser: the student opens the dish from the home screen and sees the sheet filled |
| J4.2 Changing pax rescales; a line edited by hand keeps its value and is marked | API: after a hand edit, pax 10, 3, 7 leaves the edited line alone and scales the others from the dish's quantities (no drift). Unit tests for scaling and rounding. Browser: pax four times after a hand edit |
| J4.3 Change, swap, add, remove, reorder; the catalogue is unchanged | API: all in one save; a line naming a catalogue item takes the item's own name; the dish in the catalogue is the same afterwards. An archived or another college's ingredient, a quantity without a unit and an empty change are refused; a submitted record is refused (409). A line counts as changed by hand only when the student typed its quantity |
| J4.4 A missing ingredient is requested, kept as free text, and linked once approved | API: a name becomes a request only when the student leaves the field, never while typing, at most 20 waiting per student; a typed name becomes one request even when two students type it in different case; the queue hides requests no record uses; a name that is an item's other name links straight away; a professor without the grant is refused the queue; approving links both students' lines; merging links them and adds the student's word as another name, and a screen opened before the merge cannot undo it; a second decision is refused; the status history and the audit (status before and after) have the change. Browser: the student types a new ingredient and sees it requested; the principal adds it from the Requests tab; the line then shows the catalogue name |
| J4.5 Another dish only when the session allows it, and only from the syllabus | API: refused on a session that does not allow it; allowed from the syllabus; refused from outside it and for an archived syllabus dish |
| J4.6 No one else opens or changes a student's record | API: another student (same or other batch) and a professor who does not teach the batch get 404; the teaching professor and the principal read it but cannot change it (403). Browser: another student of the same batch opening the address sees "no such record" |
| J4.7 Any number of lines | API: a 60-line record saves and reads back |
| J4.8 Saves within 2 seconds and says whether it reached the server | The editor saves 0.8 s after the last change and never more than 1.5 s after the first, so steady typing saves too. It shows Saved, Saving, Not saved yet, or Not saved with the reason and a retry; offline it says so and saves when back online. A value the server would refuse is held back with its limit shown, and everything else still saves. Leaving the editor inside the app saves first, or asks. Browser: steady typing reaches the server within 2.5 s; a temperature of 450 is held back while the method saves; leaving straight after a change and opening the record again shows the change; a reload shows the same sheet |

## Evidence

`pnpm test:all` on 5 Dec 2026:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            36 tests
PASS  Integration    130 tests
PASS  Browser         46 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 165.7 KB compressed (budget 170 KB). The editor is its own 4.0 KB chunk.

**Interaction budget** (DESIGN_SYSTEM.md: interaction to next paint under 200 ms). A browser test opens a 60-line record on the production build, with the CPU slowed four times like a mid-range phone, taps "more people" three times (every line rescales), retypes a quantity and types in the method while saves run. The slowest interaction is 48 to 64 ms (192 ms even at eight times slower). It runs in its own project against the production build, because the development build is several times slower and is not what students get.

Getting there: the first version measured 1,944 ms. Line rows now redraw only when their own line changes, and each row's fields redraw only when their own value changes, so a rescale redraws one field per row. The rescale runs as a transition and keeps unchanged lines as the same objects, so React can run it again after a keystroke without redrawing every row. A save keeps unchanged lines as they are. The method and notes keep their own text while typed. Rows off screen skip layout and paint.

### Browser QA script (PLAN.md Phase 4)

| Step | Result |
|---|---|
| Change pax several times after editing one line by hand | Browser test |
| Request a missing ingredient and approve it as a professor | Browser test (approved by the principal, who holds `catalogue.edit`; a professor with the grant gets the same tab) |
| Try another student's record URL | Browser test |
| Edit on a 360 px wide screen with one thumb | The phone project runs at 412 px; the editor is one column with 44 px targets, and pax has − and + buttons. Not tested at 360 px exactly |

## How it works

- **Permissions.** `records.read` (every role) and `records.write` (students). The record rule: its student, the professors currently teaching the batch, and whoever holds `academic.manage`. Writing is its student's only. Requests are resolved with `catalogue.edit`.
- **Copying.** A record copies the dish's header and lines when it is made, so editing the dish later changes no record (J2.4) and the record never changes the dish. Each line keeps the dish's quantity at its base pax, and scaling always starts from it, so changing pax back and forth never drifts. Quantities are rounded to three decimals.
- **Saving.** The editor sends the header as a patch and the ingredient table as a whole, one save at a time; lines keep their ids, a line left out is removed as a tombstone, and each section has a version, ready for the sync rules of Phase 5. A quantity changed by hand is marked on the server too.
- **Requests.** One open request per name in a college. A second student's line joins it. Approving it adds the item (with the student's word as another name when the item is named otherwise), or points at an existing one; draft lines then take the item's name.
- **Retries.** The app no longer retries an answer of 4xx (refused, not found): those screens appear at once instead of after several seconds.

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| Rounding of scaled quantities | Three decimals, as stored; shown without trailing zeros | Round by unit (whole grams, one decimal for kg), if the college prefers |
| Who resolves requests | Whoever holds `catalogue.edit`: the principal and professors with the grant, for the whole college | Professors only for their own batches' requests |
| Linking a request to submitted records | The line links to the item but keeps the student's own wording | Leave submitted records completely untouched |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| Working offline: the outbox, device storage and the sync rules | Planned | Phase 5 |
| Submit and sign-off | Planned | Phase 5 |
| Drag to reorder | Up and down buttons work by touch and keyboard; drag is an addition | Later, if asked |
| The principal's view of all records, and professors' review lists | Review | Phase 7 |

## Not checked

- WebKit (iPhone) and real phones: Phase 0B. iOS Safari's wake lock and datalist behaviour in particular.
- Exactly 360 px wide.
- Rounding as the college wants it (above).

## Review

Reviewer agent.

| Round | Verdict | Findings |
|---|---|---|
| 1 | FAIL | 16. Editor: reopening a record showed the first-loaded sheet and the next save wrote it back; leaving inside the app dropped unsaved changes; lines were marked as changed by hand when the server guessed wrong; a cleared name was refilled while retyping; one invalid header value blocked every save without saying which; steady typing never saved. Requests: half-typed names opened requests, without a cap; a merge could be undone by a screen opened earlier; races between linking and deciding (a 500, a line stuck as requested, a deadlock); the merge choice preselected an item. Schema: requests could not be deleted by retention; a quantity could have no unit. API: an empty change gave a 500; an archived syllabus dish was accepted; the decision audit lacked the statuses; one claimed check had no test |

| 2 | FAIL | 4, from the round-1 fixes: a retyped name that had a request was never asked again; the 20-request cap counted requests no record uses and then refused the whole table; a hand-edit mark was lost when the quantity ended up the same; lines sent with an old pax were stored against the new one. Also noted: the merge's added name was not audited, leaving could hang on a weak connection, and the leave prompt was the browser's own |
| 3 | PASS | Two small notes, both applied: a request asked for during a save that partly failed could be dropped; the data model's wording of the cap |

Round 1: all 16 fixed; six new API tests fail without the fixes, and new browser steps cover the editor. Round 2: all fixed. A retyped name drops its old request and asks again on leaving the field; the cap counts only requests a record uses, and over it the line saves as plain text with a notice; the hand-edit mark counts as a change; the server computes the quantity of every line not changed by hand from the record's pax; the merge writes an `ingredient.updated` entry; leaving waits at most 4 s, then asks in the app's own dialog. CI also caught the interaction budget failing on its slower machine (1,128 ms): a save redrew every row, and the rescale rebuilt every line each time React ran it again. Both fixed, and the budget now runs on the production build.
