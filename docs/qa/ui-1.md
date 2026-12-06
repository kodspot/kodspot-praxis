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
