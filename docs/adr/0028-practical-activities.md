# ADR-0028: Practical activities beside dishes

Status: Accepted (Kishan, 14 Dec 2026: practicals without food preparation, and practicals combining cooking with service).

## Context

Hotel-management practicals are not all cooking: table setup, napkin folding, chair arrangement and restaurant service are taught too, and a restaurant-style practical mixes both. The college wants them in Praxis, with each student's own record, photos, procedure and marks, and without cooking fields or costing where they make no sense. The data model kept a place for this ("Other lab courses: a new `work_records.kind`").

## Decision

- **A catalogue item is a dish or an activity** (`dishes.kind`). An activity has a standard procedure (the dish's `method`), covers (`base_pax`: the guests or places its materials are for) and, if it needs them, materials; no cooking time or temperature (a check keeps them empty). The kind is set when the item is added and kept.
- **Materials sit in the ingredient catalogue** (`ingredients.kind = 'material'`: plates, chairs, napkins) so the same units, aliases and import work; a dish lists only ingredients and an activity only materials.
- **Everything else is the same practical.** A practical's menu holds dishes and activities together, grouped by course (a default course "Service and presentation" joins the menu courses); picking, places and team sizes, a student taking several items, attendance per practical (a student counts once however many items), the live view, photos and the photo wall, submit and lock, review and marks, history all work unchanged.
- **The record is of the item's kind** (`work_records.kind = 'activity'`). Its sheet names things for the work: covers, materials used, procedure followed, observations; it is never costed, needs its procedure to be submitted, and its materials are optional. Quantities scale by covers as ingredients scale by pax, per sheet; nothing is multiplied by the number of students.
- **Documents follow the kind.** The PDF journal and the Word file print an activity's covers, materials table (only if any), procedure and observations, with no ingredients or costing table. Food records print as before.

## Alternatives

- **A separate table for activities and their records.** Rejected: it would duplicate the menu, picking, places, photos, review, journal and attendance links the record already has.
- **Outside activities (J3.5) for service practicals.** Rejected: an outside activity is a session kind (where), not the work each student does; a service practical in the F&B lab is still a lab practical.

## Consequences

- Future departments (housekeeping, front office) add activities and materials, not new structures.
- The journal's title stays "Food Production Journal"; a college that wants another name for mixed journals is a later setting.
