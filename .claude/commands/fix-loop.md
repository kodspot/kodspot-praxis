---
description: Find and fix failing tests, at most three rounds, then write a report to docs/qa/
---

The find-and-fix loop of docs/TEST_PLAN.md section 6. Follow it exactly.

1. Run `pnpm test:all` (start the local database first with `pnpm stack:up` if needed).
2. Collect each failure with its error, and for browser tests the trace and screenshot in `test-results/`.
3. Decide for each failure: application bug or test bug. Write down the reason.
4. Application bug: make sure a failing test names the bug (write one first if none does), then fix the application. Never change the test to make it pass.
5. Test bug: fix the locator or the wait only. Never weaken, change or delete an `expect(` assertion. If an assertion itself looks wrong, stop and ask Kishan.
6. Re-run the affected tests, then everything.
7. Stop when everything is green or after three rounds.
8. Write `docs/qa/fix-loop-<YYYY-MM-DD>.md`: what failed, the diagnosis, what changed, what is still red.

Rules that always apply: synthetic data only; never read or print env files; never push to `main`.
