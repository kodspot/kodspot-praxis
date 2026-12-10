# ADR-0024: Themes a person chooses for their own device

Status: Accepted (Kishan, 10 Dec 2026). Amends DESIGN_SYSTEM.md section 3 ("Kishan picks one; the others are deleted") and the rule that the design preview never shows in prod. Replaces React's `<ViewTransition>` in ADR-0001's motion row: no view transitions are used.

## Context

The kickoff built three visual directions (Mise, Pass, Glasshouse) for Kishan to pick one and delete the rest. Mise became the default. On 10 Dec 2026 Kishan asked to keep Mise as the default and to add many more looks, researched from the best interfaces of the day (Apple's Liquid Glass, Google's Material 3 Expressive, Linear, Vercel, Stripe) and of our own, which a person can switch to and see on every screen, phone and laptop; and to have the design preview on the demo college again, so a college can look at them.

## Decision

- Eleven themes, all on the same components and tokens: Mise (default), Liquid, Expressive, Midnight, Mono, Aurora, Saffron, Bento, Nordic, Pass and Glasshouse. Each has light and dark, its own type, corners, shadows and motion (`--ease`, a CSS `linear()` spring where the theme has one, and `--tempo`).
- A person chooses a theme and light, dark or the phone's own setting under Appearance in the account menu. The choice stays in that browser (`praxis.direction`, `praxis.mode`), is never sent to the server, and is applied before the first paint by `apps/web/public/theme.js`. With nothing chosen, Mise follows the phone's light or dark setting, as before.
- Screens arrive by the app's own short animation, which a theme may restyle. The browser's view transitions were tried and dropped: while one plays, a tap on the page is lost.
- The design preview (`/dev/ui`, synthetic sample screens only) shows wherever dev tools are and on a demo college (its slug ends in `demo`), on prod too.

## Consequences

- Every theme must keep text at 4.5:1 and controls at 3:1 on every surface and on its page background (`scripts/themes.test.ts`), and pass axe on real screens in light and dark (`e2e/appearance.spec.ts`). A new theme is a CSS block per mode, an entry in `apps/web/src/themes.ts` and in `theme.js`; the tests fail otherwise.
- A college's white-label colour (ADR-0010) still shows in the PWA's icon and install colour; inside the app, a person's theme sets the colours. A college that wants one look for everyone would need a college-level setting: not built.
- On a shared phone the look stays for the next person (it belongs to the browser, like the install card).
- Glass (blur) stays on the bars and sheets. Its cost on a real mid-range phone is not measured, above all Liquid's 26 px; it ships because only people who choose such a theme get it, and the real-phone checklist covers it. Aurora's colour mesh is still, not moving, until a measurement says a moving one is cheap enough.
- Some themes run slower than DESIGN_SYSTEM's 320 ms ceiling at their tempo (Nordic 416 ms, Expressive and Saffron 352 ms, Liquid 336 ms) and four use springs (Liquid, Expressive, Bento, Saffron): the motion rules now say so.
