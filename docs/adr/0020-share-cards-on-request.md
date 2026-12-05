# ADR-0020: Share cards made on request, not kept

Status: Accepted (Claude, 5 Dec 2026, under Kishan's standing delegation of routine decisions). Records Phase 10's choices within D12 and D13 of the approved proposal.

## Context

J9 asks for a composer that shows the exact picture before sharing, and for the share sheet to open inside the student's tap: browsers allow `navigator.share` only during a user gesture, so the picture must be ready before the tap. D12 chose Typst for share cards as well as the journal, and D13 said the picture is pre-rendered when the composer opens.

## Decision

- **Made by the API, while the student waits.** One card is one Typst compile of a JSON file and the record's photo, then a JPEG: about 0.3 s. The API runs it (the one image carries Typst for both the API and the worker), at most two at a time in a process with 20 in line (more are told to try again), with a 20-second limit. A card whose student has gone by its turn (a newer choice cancelled it) is not made. The composer asks again for each choice of photo, design and platform; the picture it shows is the one shared.
- **Not kept.** The card goes to the student's phone and nowhere else: no `media` row, no file in S3. A share log row records the platform, the design and whether the name was on it (J9.5).
- **The caption stays on the phone.** It is built in the browser from the platform rules (`packages/shared/src/sharing.ts`), copied to the clipboard inside the tap (many apps drop text that comes with a picture), and never sent to the server.
- **Three designs in two sizes**, matching the app's directions: Mise, Pass and Glasshouse, at 1080 × 1350 (feed) and 1080 × 1920 (story). The words are placed and clipped, so a long dish name never adds a page.
- **The college's name only on reviewed work**, whatever the principal's setting allows to be shared (J9.4).

## Alternatives considered

- **A worker job, with the card stored.** The usual path for heavy work, but it adds a wait and a poll before the student can tap, a stored image of a student's work with a retention rule, and gains nothing at 0.3 s a card.
- **Drawing the card in the browser (canvas).** No server work, but a second design engine to keep in step with the journal's, and fonts and layout that differ by phone.

## Consequences

- Each change in the composer costs the server one render; limited to 120 cards an hour per session.
- With a second API instance, the two-at-a-time limit becomes per instance (a `shortcut:` in `apps/api/src/share-card.ts`).
- Design changes need new baseline pictures (`UPDATE_CARD_BASELINES=1`), looked at before committing.
