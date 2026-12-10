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

## 0C-c: "saved on this phone" only once it is (10 Dec 2026)

Found by CI on this branch: the offline record test lost the ingredient it had just added when the page was closed and opened again.

- Cause: without a connection the editor writes changes to the phone 250 ms after the last one, but said "No connection: saved on this phone" as soon as it would have sent them. Once a student had been editing offline for more than 1.5 seconds, that was at once, up to 250 ms before the write. Closing the app right after the words lost the last change.
- Fix: the words appear only once the newest change is committed to the phone's storage; until then it says "Not saved yet". If the phone refuses the write (a full one does so as it commits, after the write itself seemed to work), it says "Not saved" with the button to try again, where it used to claim the work was kept. The storage code now counts every write, photos included, as done only at that commit.
- Also: someone typing offline without a pause is written at least every 1.5 seconds (it waited for a pause before), and one of the sheet's own fields held back because it cannot be saved is named offline too, as it was online (ingredient lines are kept on the phone as typed).
- A phone with no room also keeps sending: a step it cannot note as sent no longer stops the steps after it, and the entry is deleted once all have gone; a record the server turns down no longer holds back the ones after it. A photo it cannot keep says so, and a submit neither sent nor kept says so, and is never announced as waiting.

Tests: `e2e/offline-records.spec.ts` keeps editing past 1.5 seconds offline and, as soon as the words show, reads the phone's own storage for the last change; then makes the storage refuse a write at its commit and expects "Not saved". Each failed before its fix. It also puts right, offline, a line that was held back online, and expects the words. `apps/web/src/offline/sync.test.ts` (new): every step of every waiting record goes out in order and nothing waits after, with room on the phone and without, and one turned down does not hold back the next; the last two failed before their fixes. The performance test (60 lines on a slowed phone, under 200 ms), records, two phones and catalogue pass.

### Not checked

- A real phone with no space left: the refusal is simulated in the browser.
- Typing without any pause for more than 1.5 seconds offline has no test of its own.

### Review (0C-b and 0C-c together)

| Round | Result | Findings and what was done |
|---|---|---|
| 2 | FAIL | 0C-b's wording is right. 0C-c: 1. The storage code called a write done before its commit, where a full phone refuses it, so "saved on this phone" could still be false: done only at the commit now, tested. 2. A save that lost its connection while the student typed could say "saved" over the newer change: the newer change wins. Also done: an older, slow write no longer speaks for a newer one; a submit offline settles the words too; a longest wait for someone who never pauses; a held-back value is named offline |
| 3 | FAIL | The six changes do what they say. Two new faults from them: 1. On a full phone, noting a step as sent now failed and stopped everything after it: the note may fail, the rest goes, and the entry is deleted at the end (tested). 2. Offline, an ingredient line put right still read "Not saved": only the sheet's own fields count there (tested). Also done: a submit or photo the phone refuses is not announced as kept |
| 4 | FAIL | The final delete cannot lose unsent work (checked against a newer change, a change while sending, a photo turned down, a submit already in). Two leftovers on a full phone: 1. A record the server turned down still held back every record after it: tested and fixed. 2. A submit with no answer, on a phone that could not keep it, closed as if it had worked: it now stays open and says Praxis could not be reached |
