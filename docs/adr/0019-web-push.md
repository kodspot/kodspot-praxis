# ADR-0019: Web push for announcements

Status: Accepted (Claude, 5 Dec 2026, under Kishan's standing delegation of routine decisions). Records Phase 9's choices within D16 of the approved proposal.

## Context

J10 asks for announcements in the inbox and as a push notification. The approved proposal (D16) chose standard Web Push with VAPID, sent by a background job, with the inbox as the record of truth and push best effort. This ADR records how that was built, and what the payload may hold.

## Decision

- **Standard Web Push** (RFC 8030, 8291, 8292). No push vendor SDK and no tracker. web-push 4.0 builds each request (payload encryption and the VAPID signature); the worker sends it with `fetch`, so the sending and its answers stay in our code and tests can stand in for the push service.
- **The inbox is the record.** Publishing writes one `notifications` copy per recipient in the same transaction as the announcement, then queues one `push-send` job. A push failing never loses an announcement.
- **The payload is the title and the inbox link only**, encrypted for the one browser it goes to. Push services (Google, Apple, Mozilla or Microsoft, chosen by the person's browser) see that a message was sent, never what it says. The body is read in the app.
- **One person per browser, for one sign-in.** A browser subscribing for a second person ends the first person's subscription there. A subscription belongs to the sign-in it was made in and is deleted with it: signing out, signing out elsewhere, or the session running out ends it, by the app's own limits per role (staff after 12 hours idle), so the next person on a shared or lost phone never gets the last person's notifications. The phone remembers who turned notifications on; anyone else who signs in there finds them off, never carried over without their own tap. A person keeps their newest 5 browsers. Ended subscriptions are deleted, not kept.
- **Only the browsers' own push services.** A subscription is accepted only at Google's, Mozilla's, Apple's or Microsoft's push service (`packages/shared/src/push.ts`), with a key that is a point on P-256. The worker sends nowhere else and follows no redirect, so no one can make the server call an address of their choosing.
- **Permission only after a tap**, on the inbox's notifications card (J10.4). On an iPhone, push works only in the app added to the Home Screen; the card says how, before anything else. Where the browser offers installing the app (Android, desktop Chrome), the card offers it.
- **Retries go to those not reached.** A person counts as pushed once one of their browsers took it, and that is saved even if the job fails partway. A push service that is busy (429 or 5xx) makes the job try again, for those people only; a browser the service has forgotten (404 or 410), or one whose address or key is unusable, is deleted. A fault in our own settings fails the job instead and touches no one's subscription. Someone who already read it in the app, or was blocked since, is not pushed.
- **Keys.** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, all three or none, from the server's secrets (Phase 0B): one pair per environment, shared by the colleges on it. On the PC the pair is derived from `AUTH_SECRET`, so local env files need no change. Elsewhere without keys, push is off and the inbox says so.

## Alternatives considered

- **A push vendor (OneSignal and the like), or the Firebase SDK.** Easier dashboards, but a third-party tracker in the app, data abroad under another contract, and no gain over the standard.
- **The whole announcement in the push.** Readable on the lock screen without opening the app, but more text through push services and on lock screens of shared phones.
- **Sending with web-push's own `sendNotification`.** Fine in production; building the request and sending it ourselves lets tests check the exact encrypted payload and the retry rules without a network.

## Consequences

- Push reaches an iPhone only after the app is installed and permission given; the inbox remains the way everyone gets announcements.
- Rotating the VAPID keys ends every subscription: each browser has to turn notifications on again. Rotate only on suspicion.
- A real push needs a real phone and a real push service: checked by hand on Android and iOS in Phase 0B.
- Other notifications (a record reviewed or returned, a journal ready) stay inbox-only for now; pushing them too is the same job with another source.
