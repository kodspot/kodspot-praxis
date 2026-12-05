# Phase 5 report: writing, photos, submit, offline (J5)

5 Dec 2026. Branch `phase-5-submit-offline`. Synthetic data only.

## Result

A student can finish and submit a record in the kitchen, with or without network. They write the method with spelling and grammar suggestions that run on the phone, and can ask for a clearer version of the method to take or leave. They add dish photos from the camera, each with an optional credit; photos are shrunk on the phone and stored without EXIF or GPS. Submitting checks the required parts, records their sign-off and locks the record. Without network they can open a record they opened before, edit, photograph and submit; the screen says they are offline and what waits on the phone, and everything reaches the server once when the network is back. A professor extends or reopens the photo window.

| J5 criterion (SPEC.md) | Evidence |
|---|---|
| J5.1 Mise en place and method accept typing and pasting | Browser: typed and filled throughout; the method keeps its own text while typed |
| J5.2 Grammar on the device; "Improve my method" shows a rewrite to accept or discard; a clear "AI unavailable" state | Browser: Harper suggests "receive" for "recieve" and the student applies it; "Improve my method" without a provider says AI is unavailable. API with the provider replaced by a recorder: the rewrite comes back; the same text is served from the cache without a second call; the daily limit, the monthly budget, the off switch and a failing provider each give a clear reason; only the student's own draft. Unit tests: emails and phone numbers removed, cost in paise |
| J5.3 Camera-first photos, compressed on the device, limited per dish (default 6, max 10), optional credit; no EXIF or GPS stored | Browser: a camera JPEG with a GPS segment is stored without it, with its credit. API: EXIF and GPS removed, a renamed non-JPEG refused, a forged or expired upload address refused, the college's limit held, only the student adds or removes, only on a draft. Unit tests for the JPEG check |
| J5.4 Photos during the upload window (default 3 hours); the professor extends or reopens it | API: refused after it closes; a photo taken inside it and synced later is kept and flagged late; the teaching professor reopens it, others are refused; audited. The session sheet shows until when photos are taken, and "Open uploads" |
| J5.5 Submit checks required fields, records the sign-off (name, time), locks | API: missing method and quantities named; sign-off recorded; a change afterwards refused (409); the status history has it; work after the window is accepted and flagged late. Browser: submit and the signed-off view |
| J5.6 Offline: open a record loaded before, edit, add photos, submit; on reconnect everything syncs once, by the ADR-0004 rules | Browser on the production build: offline reload, edit, photo, submit, reload again offline, back online: the server has the edit, one photo and one submission. API for the rules: a photo sent twice is one photo; two devices' method edits keep the newest and the other as a revision; edits to different lines both survive; a line removed on one device stays removed when the other edits it |
| J5.7 The screen always shows offline state and how many changes and photos wait | Browser: "You are offline" with "1 change, 1 photo" |

## Evidence

`pnpm test:all` on 5 Dec 2026:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            42 tests
PASS  Integration    147 tests
PASS  Browser         47 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 167.1 KB compressed (budget 170 KB). The editor is a 9.9 KB chunk. The grammar checker's WebAssembly (20.6 MB, 8.5 MB compressed) is not downloaded with the app: it loads the first time a student asks for a check, and the service worker keeps it after that.

### Browser QA script (PLAN.md Phase 5)

| Step | Result |
|---|---|
| Go offline mid-edit, add photos, submit, come back online | Browser test on the production build |
| Edit the same record in two browsers | API tests with two copies of a record (rules 4 and 5); not yet in two real browsers |
| Upload a renamed non-image | API test |
| Hit the daily AI limit | API test |
| Close the upload window and try a photo | API test |

## How it works

- **Submit** (J5.5): the server checks the parts, writes the student's name and the time as the sign-off, locks the record, and flags it late if the photo window had closed (the professor decides, ADR-0004).
- **Files** (ADR-0017 amendment): `packages/storage` builds every key from the kind of file; a disk folder stands in for S3 on the PC and in CI. An upload goes to an address the server gives (on disk a signed route, on S3 a presigned URL), then the server checks the JPEG, removes all metadata and keeps it. Without storage (dev and prod until Phase 0B) the photo routes say so.
- **Offline** (ADR-0004 amendment): the device keeps the last server copy of what a student needs and each record's waiting changes as the requests themselves; photos wait with their bytes. Every send is safe to repeat by its shape, so no table of applied ids was needed. Sign-out clears the device.
- **AI help** (ADR-0007): Claude Haiku 5.5 at low effort through the official SDK, behind one `improveText`-style provider. Only the method is sent, with emails and phone numbers taken out; a test checks that no name, email, URN or college reaches the provider. 5 uses a day per student, ₹1,000 a month per college, a 30-day cache.

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| The Anthropic API key and the provider-side spend limit | Not set: the feature says "AI unavailable" until the key is in the server's environment | Needed before AI help is switched on (dev with Phase 0B) |
| The ₹500 warning to the principal | The budget stop at ₹1,000 works; the warning needs announcements | Phase 10 (announcements) |
| Cache hits and the daily limit | A text served from the cache does not count against the 5 a day | Count every tap |
| Re-encoding photos on the server | Metadata is removed by rewriting the file's structure; the picture is not re-encoded | Re-encode with an image library (sharp) when the build trusts it |
| Thumbnails | One 2048 px picture per photo, shown smaller by the browser | Server-made thumbnails with sharp, to save mobile data |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| The S3 adapter | Needs the bucket | Phase 0B |
| Retention jobs (photos, AI usage and cache, decided requests) | Built together with the retention engine | Phase 12 |
| Recovering an older text kept after a conflict, on the screen | Stored now; the screen with returns | Phase 6 (review), with returns |
| Background Sync on Android | Sending on opening and on reconnect covers Android and iOS | Later, if measurements ask for it |

## Not checked

- WebKit (iPhone) and real phones, including iOS storage eviction and the offline suite in WebKit (an exit criterion of this phase): Phase 0B.
- The real Anthropic API: no key yet. The SDK call follows the bundled reference for Claude Haiku 5.5.
- Harper on a mid-range phone: download time and memory.

## Review

Pending.
