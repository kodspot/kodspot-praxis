# Phase 7 report: the PDF journal (J8)

5 Dec 2026. Branch `phase-7-pdf-journal`. Synthetic data only.

## Result

A student opens "Journal", chooses records (all of their submitted ones are ticked) and one of three designs, and starts the journal. The worker makes the PDF in the background with Typst. The student's inbox says when it is ready, and the journal screen lists every journal they have made, with a download for 30 days and "Make it again" afterwards. The PDF has the college's name (and logo and header text when the college has them), the student's details, an index with page numbers, and one section per dish with every paper-sheet field. It also has the photos with their credits, the chef's feedback, and the rating and marks only as the college lets students see them. Both sign-offs are printed digitally, each with a blank space to sign and date by hand.

| J8 criterion (SPEC.md) | Evidence |
|---|---|
| J8.1 Select records, pick one of at least three designs, see a preview, start the export | Browser: both records chosen, the Pass design picked, the journal made and downloaded. Each design shows a page of itself before the student chooses |
| J8.2 College header, student details, index with page numbers, a section per dish with every paper-sheet field, photos with credits, digital sign-offs and blank signature spaces | API with real Typst: the text of the PDF has every field of SPEC section 4 (sheet number, student and URN, semester, date, pax, cooking time, temperature, dish and menu, numbered ingredient lines with quantity, unit and mise en place, method with its line breaks, yield, portion size, note, photo credit, feedback, rating, marks, both sign-offs, "Signature" and "Date") |
| J8.3 Ratings and marks only if students may see them | API: with marks hidden, the PDF has the rating and no marks |
| J8.4 In the background; notified; download; past exports; 30-day expiry; made again | API: the export is queued, rendered by the worker's job and listed as ready with its page count; the inbox has "ready"; after its expiry it is listed as expired, the download answers 410, and "make it again" renders it once more; a ready one is not made again; a failure is listed and told |
| J8.5 Only the student's own records | API: another student's record and the student's own draft are refused; another student gets 404 for the file, staff 403. The worker checks ownership again |
| J8.6 A 30-dish journal with photos within the budget | `scripts/journal-samples.ts --budget`: 30 dishes and 90 photo-like photos. On arm64 in CI each design took 0.4 s and came to 16.6 MB, inside a 768 MB memory limit (budget: under 10 s and 25 MB, inside 768 MB); the job fails above it |

## Evidence

`pnpm test:all` on 5 Dec 2026 (the integration layer run again on its own after one expectation gained the new `journal.export` permission):

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            58 tests
PASS  Integration    178 tests
PASS  Browser         53 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 168.7 KB compressed (budget 170 KB). The journal screen is its own chunk; the three design previews are 45 KB images loaded on that screen only.

### Browser QA script (PLAN.md Phase 7)

| Step | Result |
|---|---|
| Export 30 dishes with photos | `--budget` run (90 photos); the browser test makes a two-record journal end to end |
| Export a record with no photos and one with ten | The sample journal has dishes with 0 to 3 photos; a dish with ten photos flows onto further pages (two per row). Not yet run with ten in a test |
| Print one copy and check margins and signature spaces | Waits for Kishan: sample PDFs in `docs/qa/phase-7-samples/` |
| Try to export another student's record | API test |

## How it works

- **Data** (migration `20261205140000_pdf_exports`): `pdf_exports` and `pdf_export_items`; the file is a `media` row of kind `pdf_export`; two inbox types, `export_ready` and `export_failed`.
- **API** (`apps/api/src/modules/journal.ts`): the student's records to choose from, the export, the list, the file and "make it again". Permission `journal.export` (students), 10 exports an hour.
- **Worker** (`apps/worker/src/journal.ts`): reads everything under the college's tenant context, makes 1000 px print copies of the photos with sharp, writes `journal.json`, runs Typst with a one-minute limit in a temporary folder, keeps the PDF and tells the student. One retry, then the export is marked failed with words the student can act on.
- **Designs** (`packages/render-templates/journal`): Mise, Pass and Glasshouse on one shared layout, with open-licence fonts committed to the repo (ADR-0006 amendment).
- **Typst** 0.15.1 is installed by `pnpm stack:up` and pinned in the image, both by SHA-256.

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| The three designs | Mise, Pass and Glasshouse: print `docs/qa/phase-7-samples/*.pdf` and say which to keep or change (exit criterion of this phase) | Design rounds on the one you prefer |
| Which records can go in | Submitted and reviewed ones only, in sheet order | Drafts too, marked as drafts |
| Photo print size | 1000 px, about 300 dpi at the printed size | 1200 px with a lower quality |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| Deleting files after 30 days | They are refused for download at once; the retention engine deletes | Phase 12 |
| The college logo in the PDF | Printed when the college has a JPEG logo; uploading a logo is not built yet | Branding upload, with Phase 0B storage |
| Page PNG snapshots per design | Baselines only from the Linux Playwright image (CLAUDE.md); text extraction checks the content now | With the Linux visual baselines |
| The worker as its own container | The image has the worker and Typst; running it is deploy work | Phase 0B |

## Not checked

- A printed copy: margins and signature spaces on paper (Kishan).
- The image build with Typst and sharp: CI builds it; the PC has no Docker.
- WebKit and real phones: Phase 0B.

## Review

**Round 1** (reviewer agent, 5 Dec 2026): FAIL with 6 findings. All fixed:

| # | Finding | Fix |
|---|---|---|
| 1 | An export whose worker was killed or ran out of time stayed "being made" for ever, and could not be made again | Waiting or being made for more than 10 minutes counts as failed, with "The journal took too long to make. Make it again." Integration test |
| 2 | The worker checked whose records they were, not their status: "make it again" could print a record returned for correction since | The worker takes only submitted or reviewed records. Integration test with a draft and another student's record put into the export directly; it fails on the old worker |
| 3 | Every submitted record was ticked by default, over the limit of 100 for some students | All are ticked only when they fit; the screen shows the limit and holds the button above it |
| 4 | The export rows had no retention rule | DATA_MODEL: usage data, 1 year or with the account, applied by the retention engine |
| 5 | The J8.6 check in CI measured time and size, not the 768 MB limit | The designs render inside `systemd-run -p MemoryMax=768M` |
| 6 | The test checked the "URN" label, not the student's URN | It checks the URN itself |

**Round 2** (5 Dec 2026): PASS. The fixes hold. Accepted: if an old job runs late after a journal is made again, two renders can race; the later one wins and the earlier leaves a media row that the retention engine clears (`delete_after` is set). The memory-limited CI step ran: each design 0.5 s and 16.6 MB inside 768 MB on arm64.
