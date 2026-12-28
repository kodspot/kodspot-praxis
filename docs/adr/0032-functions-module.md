# ADR-0032: Functions as a module of their own, and the Chef role

Status: Accepted (Kishan, 24 Dec 2026). Since 28 Dec 2026 the app calls the module "Banquet orders" (Kishan); the code, the address and this record keep "function".

## Context

The college caters real functions as hospitality training: a customer asks a professor for a lunch for 20 to 50 people, the professor agrees a menu, the principal permits it on a paper "Banquet Event Order / Function Prospectus" that the Registrar signs, a chef and hand-picked students from any batch run it, and 30 to 40 happen in a month. Today the planning is on WhatsApp. Praxis has one "session" concept, `activity_sessions`, and everything a student does hangs on it through one batch: about 85 places in sessions, records, attendance, marking, photos and the dashboard rely on a session belonging to one batch for good.

## Decision

- **A function is not a session.** It gets its own tables (`functions`, `function_items`, and child tables in later slices) and its own module, `functions`, off until the principal turns it on. Practicals, sheets, attendance and the stock register are not changed.
- **It reuses what fits.** The venue is a lab (with the planner's own clash lock, so a practical and a function see each other), the menu will link to Catalogue dishes, history is `status_events`, changes are in `audit_log`, people are told through `notifications` and push.
- **The principal's permission covers named terms**: date, timings, venue, price per head, nature, most guests and the booking party (audit A42), kept as `functions.permitted`; a change to who is billed, the mobile, the payment or who is in charge keeps the permission and tells the principal which changed. A change to one of them sets the function back to `awaiting` while the earlier permission stands; refusing, withdrawing or cancelling clears it, so no one works on from a permission that has ended. Whether a menu change is "substantial" cannot be told by a program, so it never goes back by itself: the planner asks again by hand, and the principal can withdraw.
- **Chef is a role and a duty.** A role, like the Stores Manager, for a chef who is not a professor: staff, second factor, never in a batch, `catalogue.read` and `functions.read`. On a function, "chef" is a duty (Phase 23b) that a professor holds the same way, so both cases work without a second account.
- **A professor plans functions by the principal's grant** (`functions.manage`, with `functions.read`), like "Keep stores". Whoever plans may change any function of the college: the group is small and named by the principal, colleagues cover for each other, and each change is audited.
- **The customer is not a user.** Their name, billing address and mobile are fields of the function, read only by planners and the principal, kept out of the audit log and the inbox. Of the ID card only a tick is kept.
- **No attendance for functions.** Participation is confirmed by the in-charge at closing (Phase 23d) and becomes the person's function log; it never touches `attendance_entries` or the 75% figure.
- **Module setup lives in the module.** The college's Settings holds only the on/off switch.

- **The record of functions is its own paper.** Confirmed work shows in My records, on the person's sheet for staff, and as a "Record of functions" PDF (Phase 23d). It is not a page of the PDF journal: the journal's three designs have printed baselines Kishan checked, and a function is not a lab record.
- **One template for the module's papers.** The prospectus, the register and the reports come from one Typst file, rendered in the API on request as the lab poster is, and are never stored: a prospectus is reproducible from its frozen version, and a register is a view of the day it is printed.

## Alternatives considered

- **A new kind of `activity_sessions`.** Rejected: a session's batch is not null and never changes, and each access rule reads it; a function has people from many batches and an outside customer.
- **A student sheet (`work_records`) per function.** Rejected for now (Kishan, 24 Dec 2026): the function log is enough unless the college asks for reports or marks. It would have meant a sheet that points at either a session or a function, the riskiest change to working code.
- **Uploading the customer's ID copy.** Rejected: a tick that it was collected is enough, and no ID scans are stored.
- **Sending every menu change back to the principal.** Rejected: menus change several times before a function; it would burden the principal for nothing.

## Consequences

- The erasure job and the access bundle must learn the team's tables when they arrive (Phase 23b); Phase 23a stores staff ids only.
- A professor who plans functions will see every student's name, URN and batch when choosing a team (Phase 23b): wider than their own batches, and said on the People switch.
- The customer's details need a retention period from the college (PRIVACY.md section 11, question 17); none is removed until it is given.
- A function ends on the day it starts; one that runs past midnight needs a second date field.
- The practical planner does not yet warn of a function in its lab; the function's form warns of the practical.

## Amendment, 24 Dec 2026 (Phase 24): the menu is built from the Catalogue, and the stores give out for a function

After Kishan's check of v0.9.1 on prod. A function stays a thing of its own; what changes is how much of the kitchen's existing data it uses.

- **A menu line points at a dish and a course.** `function_items` gains `course_id` and `pax`. The course is kept on the line, not read from the dish each time, so a typed line can have one and a paper issued today does not change when the Catalogue is reordered tomorrow. A function has no menu table of its own design: the dish, its recipe, its ingredients, their rates and conversions are the Catalogue's, read as the practical planner and the stores' estimate read them.
- **Giving out is two kinds of the stock register**, `issued` and `returned`, naming the function as `used` names a practical. No reservation table and no second ledger: the stock is still the sum of one store's entries, each made under that store's lock at the weighted average. A return is valued at what that function's issues cost, so a function that gets everything back costs nothing.
- **What a function cost is a sum, not a column.** It is read from the register each time (issues less returns, an undone entry left out), so it cannot drift from the stock.
- **Rejected: taking stock automatically from the estimate** when a function is permitted or completed. An estimate from recipes is not what was handed over; a register that books guesses stops being trusted. The stores manager records what is given, starting from the estimate.
- **Rejected: refusing an issue larger than the stock.** The register may be behind the shelf (a delivery not entered yet), and wastage and practicals can already take it below zero; the sheet shows what the store has and marks what is short.
