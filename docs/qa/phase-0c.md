# Phase 0C: after the first release

Work after v0.1.3 reached prod (10 Dec 2026): what the demo and the re-tests turned up, and the design round.

## 0C-b: the per-address limits clear on time (10 Dec 2026)

Found by the long browser run on the PC (47 minutes, all its sign-ins from one address): the last five tests that sign someone in were refused with 429, "too many requests".

- Cause: the auth library's own memory store starts a limit's window again at every request. "200 sign-ins in 15 minutes per address" therefore cleared only after 15 minutes with no sign-in at all, and "60 password-reset emails an hour" only after an hour with none. Students and staff at college share one public address, so on a busy day the 200th sign-in would have locked everyone there out until a quiet quarter of an hour. The limits on every other auth path counted the same way.
- Fix: the library counts through our own store (`packages/auth/src/rate-window.ts`): a window starts at its first request and ends on time. The numbers are unchanged and now mean what SECURITY.md section 6 says. Our other counters (the per-account guard, codes, attendance scans, the API's general limit) already counted this way.
- What it changes for an attacker: one address may try 200 sign-ins in every 15 minutes, as documented, where before it would have been stopped until it went quiet. The protection against guessing is the per-account lock (5 failures in 15 minutes), unchanged, with Turnstile on every sign-in.

Tests: `apps/api/test/auth.int.test.ts` ("counts a college's shared address by fixed windows"): 100 requests, 100 more ten minutes later, the next refused; at 16 minutes 200 pass again and the next is refused. Failed before the fix (all 200 refused at 16 minutes). The whole auth file passes (49).

### Not checked

- Counts live in the API process, so a deploy clears them, as before; a second API instance would need a shared store (ARCHITECTURE.md scale path).
