# Phase 0C: after the first release

Work after v0.1.3 reached prod (10 Dec 2026): what the demo and the re-tests turned up, and the design round.

## 0C-b: the per-address limits clear on time (10 Dec 2026)

Found by the long browser run on the PC (47 minutes, all its sign-ins from one address): the last five tests that sign someone in were refused with 429, "too many requests".

- Cause: the auth library's own memory store starts a limit's window again at every request it allows, so a count clears only after a whole window with no request. With "200 sign-ins in 15 minutes per address", sign-ins a few minutes apart all day add up. Students and staff at college share one public address, so on a busy day the 200th sign-in would have locked everyone there out for 15 minutes, and every 200th after it; the 60th password-reset email, for an hour. The limits on every other auth path counted the same way.
- Fix: the library counts through our own store (`packages/auth/src/rate-window.ts`): a window starts at its first request and ends on time. The numbers are unchanged and now mean what SECURITY.md section 6 says. Our other counters (the per-account guard, attendance scans, the API's general limit) already counted this way; wrong codes are a lock after 5 in a row, not a window.
- What it changes for an attacker: one address may try 200 sign-ins in every 15 minutes, as documented, where before it got 200 and then a 15-minute stop. Across the end of a window it can send up to about 400 close together, as with any fixed window. The protection against guessing is the per-account lock (5 failures in 15 minutes), unchanged, with Turnstile on every sign-in.

Tests: `apps/api/test/auth.int.test.ts` ("counts a college's shared address by fixed windows"): 100 requests, 100 more ten minutes later, the next refused; at 16 minutes 200 pass again and the next is refused. Failed before the fix (all 200 refused at 16 minutes). The whole auth file passes (49).

### Not checked

- Counts live in the API process, so a deploy clears them, as before; a second API instance would need a shared store (ARCHITECTURE.md scale path).

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | PASS | Same keys, rules and answers as the library's store; no bypass across college hosts; memory capped as before; the test fails without the change. Noted and done: the old store restarted its window only at requests it allowed, so its lockout ended after 15 minutes and came back, and was not endless: the wording here, in SECURITY.md and in the code is corrected; the burst a fixed window allows across its end is named; ADR-0014 no longer says the limits live in the database |
