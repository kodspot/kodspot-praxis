# Phase 0C: after the first release

Work after v0.1.3 reached prod (10 Dec 2026): what the demo and the re-tests turned up, and the design round.

## 0C-a: themes a person chooses (10 Dec 2026)

Kishan's design round: keep the default look, bring the design preview back, and add many more looks anyone can switch to and see everywhere (ADR-0024, DESIGN_SYSTEM.md section 3).

- Eleven themes on the same components, each in light and dark: Mise (the default, unchanged), Liquid, Expressive, Midnight, Mono, Aurora, Saffron, Bento, Nordic, Pass and Glasshouse. A theme is a block of tokens: colours, type, corners, shadows, background and motion.
- Appearance, in the account menu: every theme drawn as a card in its own style, and light, dark or the same as the device. The choice is kept in that browser only, changes every screen at once, and holds after a reload and when the app opens offline.
- The design preview (`/dev/ui`, made-up content) shows every theme on six sample screens, in a phone frame or at laptop width, on dev and on a demo college.
- Seen by eye: all eleven, light and dark, on Today, the record editor and the review, at phone and laptop width.

Tests: `scripts/themes.test.ts` (24): every text at 4.5:1 and every control at 3:1, on every surface and at every colour of the page background; the three lists of theme names match. `e2e/appearance.spec.ts`: choose, reload, follow the device, the arrow keys, back to the default; axe on Today in all 22 looks, and on Appearance in light and dark; a tap while a screen is still arriving counts. `e2e/offline.spec.ts`: the chosen look when the app opens offline. `apps/api/src/design-preview.test.ts`: who sees the preview.

The whole browser suite ran on the PC before the last fixes: 145 passed, 12 skipped, 8 failed. Five were the sign-in limit of 0C-b, a true fault. The other three were this PC: a probe beside the run timed an empty Windows command (`cmd /c exit`), which took between 2 and 28 seconds to start at times. PostgreSQL on Windows starts a process for each new connection, so a call waiting for one waits as long (one took 30.7 seconds while two sent with it took under 0.1); Chromium was slow to close the same way. The API process itself never stopped, and a connection that starts no process never took more than 0.03 seconds. Prod runs Linux: none of its 141 requests after v0.1.3 took over a second. This also explains the five late failures noted in phase-0b.md, 0B-z.

### Not checked

- The cost of the glass themes (above all Liquid) on a real mid-range phone: on the real-phone checklist, section 7. The default look keeps the blur behind its phone header, as before, and gains none.
- The browser suite against live dev: its test key is only on the VM.

### Review

| Round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 11. The default look had changed in places (its light and dark rule, its instant screen change): put back, with a test that the three lists of themes match. Contrast was checked on surfaces only: now on every colour of the page background, and 3:1 for controls. The cards became native radios with short names and a visible focus ring. Cost on phones: Aurora's moving mesh and full-screen blur removed. The preview shows by the demo college's slug. Two browser tests repaired without weakening them |
| 2 | FAIL | 1. The chosen look was lost when the app opened offline: the app applies it again at start, the service worker keeps `theme.js`, tested. 2. A theme inside another kept the outer one's motion: easing, durations and the header line are declared on every theme root, and the preview puts its theme on the page. 3. A tap during a screen change was lost (proved with a test): the browser's view transitions are gone, each theme styles how a screen arrives instead, and the tap counts. 4. The docs implied the glass had been measured: they say it has not, and the phone checklist covers it. The stricter contrast test found Bento's accent and Saffron's status colours a little weak on the page: darker now |
| 3 | FAIL | The code passes. CLAUDE.md called Phase 0B done without evidence of its isolation check on live dev: the check was made the same day (below) and the status says what is still open |
| 4 | FAIL | Documents only. The status left out two more open items of Phase 0B, the seed-inbox test of invite emails and a real bounce seen end to end: named now, and both are on the go-live checklist (PLAN Phase 14). The rest, the isolation check included, matches the code |

## v0.1.4 on prod (10 Dec 2026)

Approved by Kishan, who tried the themes on dev first, the glass ones included, and reported no problem. Prod runs the same image digest as dev; the workflow took its backup first.

| Check, right after | Result |
|---|---|
| API, worker, database, tunnel | Up; `/readyz` 200 on both prod hosts; no error line in the API's or the worker's log |
| Memory and disk on the VM | 2.4 GB of memory free; disk 74% full, of which 15 GB is old image-build cache from the first days, when images were built on the VM |
| Signed out on the demo college, phone size | The design preview opens; a chosen theme holds after a reload and with the network off, where the app says it is offline within 3 seconds |
| `praxis-kle` | No college there yet, and no design preview |

Decisions Kishan made with it are in `docs/PRIVACY.md` sections 7 and 11 and `docs/SPEC.md` section 10: a deleted person's data is held for a year; the college takes the legal documents; Praxis stays for this one college for now.

Not checked: which lines of the real-phone checklist Kishan went through (above all a push on a real phone), and where the invite emails landed.

## 0C-d: people are told that a copy stays a year (10 Dec 2026)

Kishan decided that a deleted person's data is held for a year, the value the app already used. The emails and the inbox warning named only the day the data leaves the app, as if nothing stayed. They now add: "A locked copy that no one at your college can open is kept for 365 days after that, then erased." The number follows the college's setting, and with no hold the sentence is left out. The documents say what the copy holds, what goes on the first night, and that the same year applies after a course ends.

Tests: `apps/worker/test/email.int.test.ts` (the deletion notice and the course-end warning, with the hold and without); it failed before the change. The email, retention and removal tests pass (35).

Kishan decided the same day that the extra year stays after a course ends too: the records leave the app a year after it, and the locked copy a year later.

| Review round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | Documents only then. Four places still called the hold open; section 7 of PRIVACY.md gave the wrong end date (it is 365 days from the night of the erasure) and overstated what the copy holds; the same hold after a course ends was written nowhere, and the emails did not mention the copy; the go-live list had dropped the signed agreement and publishing the notice and terms; the status lines left out the legal documents. All corrected, the emails with a test |
| 2 | FAIL | The code is right: no one at the college can open the copy, and it goes when the notice says. Three lines of the documents: the notice's list was checked against what the app can hold; the reason given for dropping the year after a course was too strong (consents, marks and records changed in that last year); ADR-0021 still said the super-admin tool reads the archive. Corrected; the inbox warning's sentence is tested too |
| 3 | FAIL | One sentence: the hold does not keep sign-in sessions, which go on the first night either way. Corrected, with Kishan's decision on the year after a course |

## 0C-e: glass Saffron, the passkey link, a tidy server (10 Dec 2026)

Kishan's requests after trying v0.1.4 on prod.

- Saffron has the glass look: translucent cards with a bright edge over a saffron, marigold and curry-leaf glow, the floating glass tab bar, 22 px of blur on the bars and sheets only, light and dark. Screens rise in with its spring, and its three colours draw themselves across the top once. No parallax: the background already stays still behind the cards, which gives the depth without any cost while scrolling.
- A phone that will not add a passkey (Kishan's did not, in the installed app) now shows the app's address with "Copy the link", to open in Chrome or Safari; the authenticator app stays offered below. A laptop shows neither.
- The server: 18 GB of build cache and nine app images from the days when images were built on the VM are gone (disk 74% to 26%), with Kishan's approval; prod answered throughout. `infra/release.sh` clears build leftovers older than a week after each release, and the health check still warns at 85%.

Kishan also reports, from prod: the invite email came to his inbox, not to spam (he reads Gmail); a professor's onboarding, the password reset and the authenticator set-up worked on his phone.

Tests: `e2e/auth.spec.ts` (the link shown and copied on a phone, absent on a laptop; failed before); `scripts/themes.test.ts` on the new Saffron, light and dark; `e2e/appearance.spec.ts`. The accessibility check waits for the animations running when it starts by asking again, not by each one's own promise, which sometimes never settled and hung the test (16 of 16 runs pass after).

| Review round | Result | Findings and what was done |
|---|---|---|
| 1 | FAIL | 1. The link stayed on screen after going on with the authenticator app: gone as soon as that starts, tested. 2. Saffron's line drew itself with the theme's spring, which passes its end: for a moment it was wider than the phone, which widens the page. It has a curve that does not, and the length every arrival has, so the motion rule holds. 3. The accessibility check's new wait could wait for ever on a screen that keeps starting short animations (the attendance code): it waits for those running when it starts |
| 2 | PASS | All fixed. Noted and done: a mistyped password in the authenticator set-up said "The password could not be changed"; it now says that the password is not right (tested) |

Not checked: a real push; invite emails at Outlook, Yahoo and the college's own address; why his phone refused the passkey inside the installed app.

## Two colleges on live dev (10 Dec 2026)

The exit criterion of Phase 0B that had no evidence: one college cannot reach another's data on the real dev hosts. Read-only, with synthetic accounts, through Cloudflare Access, on the image dev and prod both ran (v0.1.3).

| Check | Result |
|---|---|
| College A's signed-in principal (passkey confirmed): their cookie sent to College B's host, 16 lists and 21 single addresses (people, sessions, dishes, announcements, records) | 401 on all 37; B's start page sees no one signed in |
| Control: the same addresses at College A | 14 answer; the other 7 do not exist there either and prove nothing |
| College B's student, professor and principal at their own host, asking for A's ids | 403 or 404 on all; none of A's 183 ids in any list they can open. B's staff stop at the passkey step, so theirs is a 403 before any lookup |
| College A's principal asking for a person of College B: profile, privacy, permissions, photo | 404 on all four; the control, a person of A, answers 200 |
| B's cookies at A, and a B address and password used to sign in at A | 401 |
| The session cookie | `__Host-`, for that host only |

### Not checked

- The full browser suite against live dev (PLAN Phase 0B): its test key is only on the VM.
- College B holds people but no labs or records, so A's principal could ask only for a person of B. In CI, every guarded route refuses another college's session (the authorisation matrix), row-level security is checked on every tenant table, and the modules' integration tests ask for another college's ids.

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
| 5 | PASS | Both fixed, and the whole change is complete and consistent |
