# Phase 9 report: announcements and push (J10)

5 Dec 2026. Branch `phase-9-announcements`. Synthetic data only.

## Result

The principal writes an announcement (title and message) and sends it to everyone, everyone with one role, or one batch (its students and professors). It lands at once in each recipient's inbox, unread, with the nav's unread count; opening it shows all of it and marks it read. The principal's list shows how many have read each one, and the announcement's page lists who has and who has not. Anyone who turned notifications on for their phone also gets a push with the title; tapping it opens the inbox. Notifications are turned on from the inbox, only after a tap. On an iPhone the card first explains Add to Home Screen; where the browser offers installing the app, the card offers it. Blocked notifications leave the inbox working. No one outside the audience gets a copy, and no one but the principal can fetch an announcement.

| J10 criterion (SPEC.md) | Evidence |
|---|---|
| J10.1 The principal writes and publishes to everyone, a role or a batch | API: each audience; another college's role or batch refused; empty or long text refused; only the principal publishes. Browser: written and published to one batch from the screen |
| J10.2 Recipients see it in the inbox with an unread badge, and get a push if subscribed | API: an unread copy for each recipient, not the author, and one push job queued. Worker: each browser gets the title and inbox link, encrypted for it alone (decrypted in the test as the browser would; another browser's key fails), signed with the server's VAPID key. Browser: unread in the inbox, all of it on opening |
| J10.3 The principal sees who has read it | API: counts and the readers list, read first. Browser: "Read by 1 of 1" and the reader's time |
| J10.4 The permission prompt only after a tap; on iOS, Add to Home Screen first | Browser: the browser's prompt is watched on a never-asked phone: not asked on opening the app or the inbox, asked once on the tap. An iPhone outside the installed app (no push there) is told to add it to the Home Screen, with no button to turn on |
| J10.5 Outside the audience: never received, cannot be fetched | API: a student of another batch gets no copy of a batch's announcement, and a professor none of one sent to the student role; students and professors get 403 on the announcement and the audience list; another college's principal gets 404. Browser: a student of another batch never sees it |

## Evidence

`pnpm test:all` on 5 Dec 2026, after review round 2:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            69 tests
PASS  Integration    217 tests
PASS  Browser         59 tests (phone, laptop, offline, performance)
```

One earlier full run failed the unit layer once; its output was not kept, and it did not come back in five unit runs on their own or in the full run above. Noted, not explained.

First-load JavaScript: 168.7 KB compressed (budget 170 KB). The push code loads apart from the first screen; the announcements screen is its own chunk.

### Browser QA script (PLAN.md Phase 9)

| Step | Result |
|---|---|
| Publish to one batch and check another batch's inbox | Browser test (both projects) and API test |
| Subscribe, publish, receive on Android | Not possible without a real phone and push service: Phase 0B. The worker test sends to a stand-in push service and decrypts what it got |
| On an iPhone: install, allow, receive | Needs an iPhone: Phase 0B |
| Block notifications and check the app still shows the inbox | Browser test: with permission denied the card says so and the inbox works |

## How it works

- **Data** (migration `20261205160000_announcements_and_push`): `announcements`; `push_subscriptions`; `notifications` gains the `announcement` type, the foreign key to its announcement and one copy per person. Permission `announcements.publish` for the principal.
- **Publishing** writes the announcement, one inbox copy per recipient (one `INSERT ... SELECT` for the audience) and the push job in one transaction (ADR-0014).
- **The push job** (`apps/worker/src/push.ts`, queue `push-send`): builds each request with web-push 4.0 and sends it with `fetch`. A person counts as pushed once one browser took it; a busy push service means a retry for those not reached; a forgotten browser is revoked; someone who already read it is skipped (ADR-0019).
- **Keys**: `VAPID_*` from the environment, all three or none; on the PC derived from `AUTH_SECRET`.
- **The phone** (`apps/web/src/push.ts`, `public/sw.js`): the card's states (on, off, blocked, install first, unsupported, not set up), the subscription kept in step once per page load, ended at sign-out; the service worker shows the notification and opens the inbox on a tap.

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| What a push shows | The title only; the message is read in the app (ADR-0019) | The whole message on the lock screen |
| Who "a batch" reaches | Its students and its professors | Students only |
| Who "everyone" reaches | Every invited or active person except the author | Active people only |
| Other notifications (record reviewed, journal ready) | Inbox only, as before | Pushed too: the same job with another source |
| The legal basis for push (a legal point) | Education: the college's own notices, opted into through the browser's prompt, off at any time; the inbox carries everything either way. Listed as PRIVACY.md question 10 for the lawyer | A consent purpose in the ledger, with a parent's letter for students under 18 |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| A real push on Android and iOS, with screenshots (PLAN exit criterion) | Needs real phones, the deployed app and real push services | Phase 0B |
| VAPID keys for dev and prod | Secrets for the servers | Phase 0B (RUNBOOK section 8) |
| Paging the principal's list past 100 announcements | Years away for one college | When needed (`shortcut:` in the code) |
| Deleting announcements and their copies after a year | The retention engine | Phase 12 |

## Not checked

- Real push delivery through Google, Apple or Mozilla, on real phones; the iPhone install-then-allow path.
- The notification icon (`/api/icon.svg`) on Android, which may show the browser's own icon for an SVG.

## Review

### Round 1: FAIL, 5 findings, all fixed

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | A key that is not a point on P-256 made the push job throw before anyone was marked pushed: retries re-sent to those already reached, and everyone after the bad row was never reached | The API refuses such a key. The worker builds each request inside its error handling and deletes a subscription no message can be built for. Who was reached is saved even if the job fails partway | API: an off-curve key refused. Worker: an off-curve key next to a good one; the good one is reached, the bad row deleted, both marked done. Both failed first (the worker with the exact error) |
| 2 | SSRF: any https address was accepted as an endpoint, and redirects were followed | Only the browsers' own push services (Google, Mozilla, Apple, Microsoft), the default port, no credentials, checked by the API and again by the worker; `redirect: 'error'`; at most 5 browsers per person | Unit: the allowlist against lookalike hosts, ports, credentials, loopback and the metadata address. API: refused; newest 5 kept. Failed first |
| 3 | J10.4 had no test | Browser: the prompt is watched (asked only on the tap, once); an iPhone without push is told to add the app to the Home Screen | Browser test |
| 4 | A subscription outlived the sign-in | It belongs to the session it was made in (`session_id`, deleted with the session); the worker pushes only to unexpired sessions; the phone unsubscribes even when the server call fails | API: signing out deletes it. Worker: an expired session gets no push |
| 5 | Legal basis and retention of subscriptions did not match the code | Ended subscriptions are deleted, not kept. The basis is recorded as education, opted into through the browser's prompt, with the question for the lawyer (PRIVACY.md question 10) and in Decisions for Kishan | Docs |

CI on the first push failed one browser check: the accessibility scan caught the Publish button mid-fade (its opacity animates as it becomes usable). The test now waits for the fade to finish before scanning; the scan itself is unchanged.

The migration was changed in place (not yet on `main`): `session_id` added, `revoked_at` removed.

### Round 2: FAIL, 3 new findings, all fixed

The 5 round-1 findings were confirmed fixed.

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | The worker trusted Better Auth's 7-day expiry, so a staff sign-in the app had ended (12 hours idle) still got pushes | The worker applies the app's own limits by role (`sessionExpired`, shared from `@praxis/auth/session-policy`) and drops the subscription of an ended sign-in | Worker: a professor idle 13 hours gets nothing and their row goes; failed first |
| 2 | Any error building a push counted as "gone", so one bad VAPID setting would delete every subscription | Only the subscription's own faults (not a push service, or not a P-256 key) drop it; anything else fails the job. `VAPID_SUBJECT` must parse as a URL; a mismatched key pair stops the server at start | Worker: a bad subject fails the job and keeps every row; failed first. Unit: the subject, the mismatched pair, the point check |
| 3 | A second person signing in on a phone got the first person's notifications turned on for them, with no tap | The phone remembers who turned them on; for anyone else they are turned off at sign-in | Browser: a phone holding another person's subscription drops it and saves nothing; the same person's is renewed. Failed first on the previous code |

Also: two subscribes for one browser at once now upsert instead of answering 500; "sign out everywhere else" is tested to end the other phones' subscriptions; the prompt counter in the browser test now counts every page of the visit.

### Round 3: PASS

All three round-2 findings were confirmed fixed, with nothing new. The reviewer noted that every other way building a push can fail is already ruled out by the database's checks, so any remaining failure is our own settings and correctly fails the job.
