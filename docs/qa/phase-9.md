# Phase 9 report: announcements and push (J10)

5 Dec 2026. Branch `phase-9-announcements`. Synthetic data only.

## Result

The principal writes an announcement (title and message) and sends it to everyone, everyone with one role, or one batch (its students and professors). It lands at once in each recipient's inbox, unread, with the nav's unread count; opening it shows all of it and marks it read. The principal's list shows how many have read each one, and the announcement's page lists who has and who has not. Anyone who turned notifications on for their phone also gets a push with the title; tapping it opens the inbox. Notifications are turned on from the inbox, only after a tap. On an iPhone the card first explains Add to Home Screen; where the browser offers installing the app, the card offers it. Blocked notifications leave the inbox working. No one outside the audience gets a copy, and no one but the principal can fetch an announcement.

| J10 criterion (SPEC.md) | Evidence |
|---|---|
| J10.1 The principal writes and publishes to everyone, a role or a batch | API: each audience; another college's role or batch refused; empty or long text refused; only the principal publishes. Browser: written and published to one batch from the screen |
| J10.2 Recipients see it in the inbox with an unread badge, and get a push if subscribed | API: an unread copy for each recipient, not the author, and one push job queued. Worker: each browser gets the title and inbox link, encrypted for it alone (decrypted in the test as the browser would; another browser's key fails), signed with the college's VAPID key. Browser: unread in the inbox, all of it on opening |
| J10.3 The principal sees who has read it | API: counts and the readers list, read first. Browser: "Read by 1 of 1" and the reader's time |
| J10.4 The permission prompt only after a tap; on iOS, Add to Home Screen first | The prompt is asked only from the card's button (`turnOnPush`); the iPhone message when the browser has no push outside the installed app. Browser: the card is shown, nothing asked on load |
| J10.5 Outside the audience: never received, cannot be fetched | API: a student of another batch gets no copy of a batch's announcement, and a professor none of one sent to the student role; students and professors get 403 on the announcement and the audience list; another college's principal gets 404. Browser: a student of another batch never sees it |

## Evidence

`pnpm test:all` on 5 Dec 2026 (Format failed once on one test file left unformatted; formatted and checked again):

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            66 tests
PASS  Integration    210 tests
PASS  Browser         57 tests (phone, laptop, offline, performance)
```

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

Pending.
