# ADR-0022: The performance budgets are Playwright tests, and the server sends compressed files

Status: Accepted (Claude, 6 Dec 2026, under Kishan's standing delegation of routine decisions). Changes DESIGN_SYSTEM.md section 8 and TEST_PLAN.md, which named Lighthouse CI as the tool that would enforce the budgets. Kishan may still ask for Lighthouse.

## Context

DESIGN_SYSTEM.md section 8 sets three budgets for the phone: largest contentful paint under 2.5 s on 4G, first-load JavaScript of 170 KB or less compressed, and interaction to next paint under 200 ms. Until Phase 13 only the third was a test (the editor on a slowed CPU); the first load was measured by hand at the end of each phase, and nothing measured the paint. By 13g the first load had crept to 170.8 KB.

Measuring the paint showed the origin sent every build file uncompressed: 532 KB of script instead of about 140 KB. Cloudflare compresses at its edge in production, but nothing proved it, and the tunnel and the test stack carried the full size.

## Decision

- **Three tests in `e2e/performance.spec.ts`, on the production build** (local, or live dev with `E2E_BASE_URL`), in every `pnpm test:all` and CI run:
  - the first load: every script the page names, gzip level 9, 170 KB or less;
  - the sign-in page's largest paint on Lighthouse's mobile settings (150 ms round trips, 1.6 Mbit/s, CPU four times slower), applied through Chromium's DevTools, under 2.5 s, after the server is warmed from another browser profile;
  - the editor's answer, as before.
- **The server sends compressed copies.** `pnpm build` writes a brotli and a gzip copy beside each build text file (`scripts/precompress.ts`); `@fastify/static` sends the one the browser takes (`preCompressed`). The page itself, filled per college, is not among them.
- **The auth library loads after the page.** The sign-in screens call `auth()` (`apps/web/src/auth-client.ts`), which imports Better Auth's client once; `main.tsx` starts it at the page's `load` event, before anyone can tap "Sign in". 15 KB less in the first load.

## Alternatives considered

- **Lighthouse CI**, as planned. One more large dependency and a Chrome of its own to manage in CI; its simulated throttling is steadier than DevTools throttling. The Playwright tests use the browser the suite already has, and on this PC they agreed within 60 ms over three runs once the server was warm.
- **`@fastify/compress`** (compress on each request). Spends CPU on every response on the one small VM; the copies are made once, at build.
- **Relying on Cloudflare's edge compression.** True in production, but the origin is also reached through the tunnel and by tests; the copies cost nothing at run time.

## Consequences

- A change that breaks a budget fails the suite, not a review months later.
- Only static build files are compressed ahead, never the page or an API answer: nothing secret is compressed next to anything a visitor sends, so the compression side channels (BREACH) have nothing to read.
- DevTools throttling on a busy machine can be slower than a phone; the warm-up and the 25 % margin (about 1.85 s measured) cover that so far. If the paint test turns flaky, move to Lighthouse's simulated throttling rather than raise the budget.
- On iOS Safari, a passkey sign-in needs a recent tap. Better Auth already asks the server for options before calling WebAuthn; the auth client is loaded by then, so nothing new waits between the tap and the prompt. Proved only on Chromium here (Phase 0B, real phones).
