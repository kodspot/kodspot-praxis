# ADR-0025: Costing a practical sheet

Status: Accepted (Kishan, 14 Dec 2026, with the Phase 15 scope).

## Context

On 13 Dec 2026 Kishan asked for automatic costing of each student's sheet. The professor gives default rates; students research prices on Blinkit or in Belagavi's markets and change the rates on their own sheets; pack prices ("₹95 for 200 g") and unit conversions are needed; earlier rates must stay; totals must not use any formula the college has not given (a "~70%" rule will come later, and is not to be built). Several students may cook one dish; each keeps a separate academic record. The amounts must agree on the screen, in the professor's review, in stored records and in the printed journal.

## Decision

- **Money is integer paise.** A line's amount is `quantity in base units ÷ pack quantity in base units × pack price`, worked out in exact integer arithmetic (BigInt) and rounded half up to a paisa, once per line. The sheet's total is the sum of the rounded lines; the cost of a portion is the total over the sheet's pax, rounded the same way. One function in `packages/shared/src/costing.ts` does this for the phone, the server, the review and the PDF.
- **The college's rate** lives in `ingredient_rates`: a price for a pack in a unit of the ingredient's kind. Rows are only added; the newest is in use and the rest are history with who set them. Catalogue editors set it.
- **Each sheet line keeps its own copy** of a rate (price, pack, unit, and where it came from: college, Blinkit, local market, local shop, other). A new record copies the college's current rates; the student changes them before submitting. A later college rate changes no sheet.
- **The server stores each line's amount**, worked out again after every change (the record made, a pax change, a table saved), and the review and the PDF print the stored amounts. A submitted sheet shows what was submitted.
- **Missing is said, not blocked.** A line with no rate, no quantity, or a rate in a unit of another kind (per piece for grams) is not costed, and the sheet says which. A line marked "no price needed" (to taste) counts as neither costed nor missing. Submitting with missing rates warns and goes ahead (a reversible default, PLAN.md Phase 15).
- **No formula.** Each record stores `costing_version` (1). When the college gives its percentage rule it comes as version 2; sheets keep the version they were costed with.
- **An app from before costing** sends lines without a rate; the server keeps the stored rate rather than clearing it.
- **Prices are typed by people.** Nothing fetches Blinkit or any shop: their terms and reliability rule it out, and the requirement is the student's own research.

## Alternatives

- Store only the rates and compute amounts when shown: the PDF and review would change if the costing ever changed. Rejected: a submitted sheet must stay as submitted.
- Floating-point arithmetic: amounts such as 0.3 kg at ₹10 per 0.1 kg come out a paisa off on one device and not another. Rejected for exact integers.
- A rate per base unit (paise per gram): the student's real evidence is a pack price; converting loses it and rounds early.
- Blocking submission until every line is costed: a lab with a missing price would stop students submitting their academic work. Left as a setting to add if the college wants it.

## Consequences

- An amount over ₹1 crore on one line is refused as a slip, against its line.
- A college that changes a rate sees it only in sheets made afterwards; sheets already made keep theirs unless a student takes the new rate by hand ("Use the college rate").
- The professor's live view (Phase 15f) can compare students' totals with the cost at the recipe's quantities and the college's rates, and flag rates far from the college's (more than 50% by default).
