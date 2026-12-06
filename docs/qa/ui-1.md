# UI pass 1: Mise, finished

6 Dec 2026. Branch `ui-polish`. Synthetic data only.

## Result

The app keeps the Mise look (DESIGN_SYSTEM.md section 3). The choice of direction stays Kishan's, at `/dev/ui`. What changed, for every screen, in `packages/ui`:

- **Backdrop:** light Mise has a warm light from the top and a faint paper grain (an SVG noise tile of a few hundred bytes); dark Mise has an ember glow.
- **Motion:** each screen arrives with a short rise, and cards in a grid arrive one after another. Both are CSS only, run once, and turn off under reduced motion.
- **Phone shell:** a thin warm line under the header. The tab bar is solid, so text no longer shows through it.
- **Home:** the date beside the college's name, and each card's heading on an icon tile.
- **Dark:** the app already followed the device's dark setting at load (`apps/web/public/theme.js`). It now also follows it when it changes, unless a look was saved on the device at `/dev/ui`. The browser bar's colour matches in both.

## Evidence

| What | Evidence |
|---|---|
| Every screen readable in the dark look | New: `e2e/accessibility.spec.ts` "every screen is accessible to a … in the dark look", each role, phone. It first checks that the app is dark |
| Nothing else broken | The accessibility and sign-in suites on phone and laptop: 52 passed. The full suite is CI's, on the pull request |
| The look | Phone screenshots, light and dark, of sign-in, home and sessions, looked at during the pass (not kept in the repo) |

## Not checked

- A real iPhone or Android phone: Phase 0B.
- Visual baselines: the repo has none yet; they come only from the Linux Playwright image.
- The first-load budget is CI's performance job (the change adds CSS only).

## Contrast on the new backdrop

axe cannot measure text that sits straight on a gradient or an image: for the page headers it now reports "needs review", not a pass. Worked out by hand on the brightest part of each backdrop: light, the eyebrow (#7a3410 on #fbe1c9) about 7.2:1 and muted text (#5c5448) about 5.9:1; dark, muted text (#b4a895 on #3b2214) about 6.3:1. All above 4.5:1. Cards keep solid surfaces, which axe still checks.

## Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The live dark-setting listener ignored a look saved at `/dev/ui` after the page loaded. It now checks first; a test switches the device's setting while the app is open, then saves a look and switches again (it failed before the fix). Also taken up: under reduced motion the cards' stagger delays are now cut too, and the contrast on the backdrop is worked out above |
