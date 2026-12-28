# ADR-0006: PDF and share-image engine

Status: Accepted (Kishan, 3 Dec 2026), subject to the Phase 0 measurement

## Context

The PDF journal is the student's academic record: 20 to 30 dishes with photos, an index, the college header, sign-offs. Its quality matters as much as the app. It must render on a 4 GB VM that also runs prod. Share images are designed cards in fixed sizes.

## Decision

Use **Typst 0.15.1** for both.

- The worker runs the official static Typst binary as a child process with a timeout. The arm64 image was verified.
- Templates are `.typ` files in `packages/render-templates`. Data goes in as JSON. Photos go in as JPEG print-size copies.
- PDF output is tagged for accessibility. Typst also exports PNG, which gives share cards and template previews from the same engine. Share PNGs are converted to JPEG by sharp.
- Every template has text checks and PNG snapshot tests.

**Phase 0 exit criterion.** One real journal template (30 dishes with photos) and one share card are rendered inside a container limited like the VM's worker, and the time, peak memory and file size are recorded. The targets are set from that measurement. If Typst misses them or cannot express the chosen design, this ADR is revisited before any feature depends on it.

## Alternatives considered

- **Headless Chromium (Playwright, Puppeteer, Gotenberg).** Familiar HTML and CSS, but hundreds of MB of RAM per render on a VM shared with prod.
- **@react-pdf/renderer.** Pure JavaScript, but limited layout and typography, and slow on long photo documents.
- **WeasyPrint.** Good print CSS, but a Python sidecar and slow on long photo documents.
- **Satori with resvg, for share cards only.** CSS-like styling, but a second engine. Kept as the fallback for share cards.

## Consequences

- AI is less fluent in Typst than in HTML and CSS. Compile errors and snapshot tests are the guard.
- Typst has no blur or drop-shadow. Share-card designs must not depend on them.
- WebP support in Typst was not verified, so templates receive JPEG only.
- My expectation that a long journal compiles in seconds with little memory is unmeasured until Phase 0.

## Measurement, 4 Dec 2026 (the Phase 0A exit criterion)

A 30-dish journal (32 A4 pages, an ingredient table, method and three photos per dish) compiled with Typst 0.15.1. Typst decodes every image, so memory grows with the number of photos times their pixels.

| Photos | Peak memory | Time | PDF |
|---|---|---|---|
| 90 at 2048 px (the screen size) | about 1,020 MB; killed under a 768 MB limit on arm64 | 1.8 s | 50 MB |
| 90 at 1200 px (a print size) | about 380 MB | 0.4 s | 17 MB |

Local numbers are from the Windows dev PC; the arm64 numbers for both sizes are in the CI job "Render and grammar measurements" and `docs/qa/phase-0a.md`.

**Decision:** Typst stays. PDFs embed a 1200 px print variant made by the photo pipeline (about 500 dpi at the printed width of 60 mm), never the screen size. The worker keeps its 768 MB limit. Budgets for J8.6: a 30-dish journal renders in under 10 s inside 768 MB, and the PDF stays under 25 MB.

## Amendment, 5 Dec 2026: the journal built (Phase 7)

- **Three designs** (`packages/render-templates/journal`): Mise, Pass and Glasshouse, matching the visual directions, on one shared layout (`lib.typ`). Fonts are files in `packages/render-templates/fonts` under the SIL Open Font License: Fraunces, Bricolage Grotesque and Instrument Sans, with Typst's own Libertinus Serif; Noto Sans Kannada and Noto Sans Devanagari follow each of them in every template, so text a student or a planner types in Kannada or Hindi prints in its letters, not as empty boxes (audit A30). No system font is used (`--ignore-system-fonts`), so the PC, CI and the server print the same.
- **Photos** go in at 1000 px on the long side, JPEG quality 80, made by the worker with sharp. A photo prints about 85 mm wide, so that is about 300 dpi. At the earlier 1200 px and quality 82, 30 dishes with 90 hard-to-compress photos came to 25.5 MB, over the 25 MB budget; at 1000 px they come to 16.6 MB.
- **Measured** on the Windows PC: 30 dishes, 90 photos, each design in under 1 s. CI renders all three on arm64 in the job "Render and grammar measurements" and fails above 10 s or 25 MB.
- **Typst** is pinned by SHA-256 in `pnpm stack:up` (the PC and CI) and in the image.

## Amendment, 28 Dec 2026: the most photos in one journal (audit A33)

Typst decodes every photo of a journal at once, about 3 MB each at 1000 px. Measured on the Windows PC with photo-like photos: 90 photos peak at about 320 MB, 120 at about 410 MB, 150 at about 505 MB. The worker's 768 MB also holds Node and the photos and PDF in `/tmp`, so a journal takes **at most 120 photos** (and 100 records). The API counts a journal's photos before queueing it, new or made again, and refuses more with a plain message; the journal screen chooses records in order within both limits and shows the photo count. CI renders a 120-photo journal inside a 768 MB limit (`scripts/journal-samples.ts <dir> 40 --most`). The PDF of 120 photos is about 22 MB, inside the 25 MB budget. The limit is for prod's worker: dev's has 384 MB, so the largest journal fails there.
