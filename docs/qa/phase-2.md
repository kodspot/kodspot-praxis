# Phase 2 report: catalogue (J2)

5 Dec 2026. Branch `phase-2-catalogue`. Synthetic data only.

## Result

Each college has its own catalogue: units with conversions, ingredients with their other names, and dishes with default lines for a base number of people. Everyone signed in can read it; the principal, or a professor the principal has allowed, changes it. Nothing is deleted: items are archived. A super-admin can load a whole catalogue from two spreadsheet files, with a dry run first. One exit criterion waits: "the college's sample imports cleanly on dev" needs the college's sample file and Phase 0B.

| J2 criterion (SPEC.md) | Evidence |
|---|---|
| J2.1 Add an ingredient with name, unit and aliases; a duplicate name or alias, ignoring case, is refused with the existing item named | API: alias found in any case; name, alias-as-name and name-as-alias clashes refused naming the item; two adds at once of the same name give one 200 and one 409. Browser: add, find by alias in capitals, duplicate refused |
| J2.2 Add a dish with base pax, default lines (quantity, unit, mise en place), cooking time, temperature and portion | API: created and read back with its lines in order. Browser: dish with one line |
| J2.3 Only the principal, or a professor with the grant, edits; everyone else refused by screen and API | API: student and professor without the grant get 403, with the grant 200; the per-role matrix covers every catalogue route. Browser: professor without the grant sees no add buttons |
| J2.4 Editing a dish changes no student record | By design: records copy a dish's lines when made (Phase 4), and the dish's lines are replaced as a whole. Tested in Phase 4 with records |
| J2.5 An item records refer to is archived, not deleted | No delete route exists. API: an archived ingredient stays in its dish, leaves the list, and is refused for a new dish; the dish can still be saved with it |
| J2.6 Bulk import validates, offers a dry run, is idempotent | API: dry run reports the same counts and keeps nothing; the real run creates; a second run creates nothing; bad rows are reported with their spreadsheet row, and a dish with a bad line is not made half-way; every run is recorded in `import_runs` |
| J2.7 Every change is audited | API tests assert `ingredient.created`, `ingredient.archived`, `dish.created`, `dish.updated`; the import writes `catalogue.imported` as the platform |

## Evidence

`pnpm test:all` on 5 Dec 2026:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            32 tests
PASS  Integration    100 tests
PASS  Browser         41 tests (phone, laptop, offline)
```

First-load JavaScript: 164.7 KB compressed (budget 170 KB); the catalogue screen is its own 4.2 KB chunk.

### Browser QA script (PLAN.md Phase 2)

| Step | Result |
|---|---|
| Add a duplicate under a different alias and case | Browser test |
| Edit a dish as a professor without the grant | Browser test (no edit controls; the dish opens read-only) and API test (403) |
| Archive an ingredient that a dish uses | API test; the sheet says how many dishes use it before archiving |
| Run the import twice and compare counts | API test |

## How it works

- **Names.** Every name and alias is stored in one compared form (Unicode-normalised, trimmed, lower case, single spaces). The duplicate check covers names and aliases together, under a per-college lock, so two people cannot add "jeera" at the same moment.
- **Units** belong to each college. The defaults are added when a college is made and after every migration, the same way as role permissions, so a college can add its own later.
- **The import** reads two CSV files, ingredients and dishes (one row per ingredient line; the dish's own details on its first row). Columns are documented in `apps/api/src/catalogue-import.ts` and the RUNBOOK. It runs as the college under row-level security, not with the platform role. A dish finds its ingredients by name or alias.

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| The college's own sample import on dev | Needs the sample file from the college and the dev server | When the file arrives, after Phase 0B |
| Ingredient requests from students and the professor's approval queue | Belongs with the record editor | Phase 4 (as planned) |
| Units the college adds or edits itself | The defaults cover a start | On request |
| Unit conversion when scaling | Scaling is Phase 4 | Phase 4 |

## Not checked

- The college's real data: duplicates, mixed units and local names are the risk PLAN.md names. The import reports each problem row; real files may need column mapping.
- WebKit (iPhone) and real phones: Phase 0B.
- The retention job for import runs: documented, built with the other retention jobs. `started_by` is always empty while the import runs only from the CLI.

## Review

Reviewer agent, two rounds.

| Round | Verdict | Findings |
|---|---|---|
| 1 | FAIL | 5: the import dropped values that were not numbers; archive and restore wrote no status history; the data model planned a link to dish lines that get new ids on every save; tiny quantities and names that normalise past 120 characters gave a 500 |
| 2 | PASS | All five fixed, each with a test that fails without the fix. Tenant isolation, authorisation, duplicate handling and audit were sound in round 1 |

The same round fixed a race the browser tests caught once: the ingredient sheet could open before the unit list loaded. It now waits, with loading and error states; the catalogue browser tests passed 12 of 12 repeated runs.

Decision recorded in DATA_MODEL.md: a record line keeps its own copy of a dish's default line and does not point back at it.
