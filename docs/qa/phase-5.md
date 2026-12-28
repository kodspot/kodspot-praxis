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

`pnpm test:all` on 5 Dec 2026, after review round 2:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            53 tests
PASS  Integration    159 tests
PASS  Browser         49 tests (phone, laptop, offline, performance)
```

First-load JavaScript: 167.1 KB compressed (budget 170 KB). The editor is a 9.9 KB chunk. The grammar checker's WebAssembly (20.6 MB, 8.5 MB compressed) is not downloaded with the app: it loads the first time a student asks for a check, and the service worker keeps it after that.

### Browser QA script (PLAN.md Phase 5)

| Step | Result |
|---|---|
| Go offline mid-edit, add photos, submit, come back online | Browser test on the production build, with a line added offline that reaches the server once |
| Edit the same record in two browsers | Browser test with two phones on one record: a line removed on one stays removed when the other saves, edits to other lines survive, a line added on one appears on the other. API tests for rules 4 and 5 |
| Upload a renamed non-image | API test |
| Hit the daily AI limit | API test |
| Close the upload window and try a photo | API test |

## How it works

- **Submit** (J5.5): the server checks the parts, writes the student's name and the time as the sign-off, locks the record, and flags it late if the photo window had closed (the professor decides, ADR-0004).
- **Files** (ADR-0017 amendment): `packages/storage` builds every key from the kind of file; a disk folder stands in for S3 on the PC and in CI. An upload goes to an address the server gives (on disk a signed route, on S3 a presigned URL), then the server checks the JPEG, removes all metadata and keeps it. Without storage (dev and prod until Phase 0B) the photo routes say so.
- **Offline** (ADR-0004 amendment): the device keeps the last server copy of what a student needs and each record's waiting changes as the requests themselves; photos wait with their bytes. Every send is safe to repeat by its shape (whole-state saves, new lines and photos with ids made on the phone), so no table of applied ids was needed. One sender per record at a time, across tabs (Web Locks), reading what waits only once it holds the lock. The order is changes, then photos, then a submit; a submit waits while photos wait. The phone holds one person's work at a time; sign-out sends what waits first and warns before deleting anything (PRIVACY.md section 8).
- **AI help** (ADR-0007): Claude Haiku 5.5 at low effort through the official SDK, behind one `improveText`-style provider. Only the method is sent, with emails, phone numbers, the student's name and URN, and the college's names and host taken out; a test checks that none of them reaches the provider. 5 uses a day per student and ₹1,000 a month per college, checked under a per-college lock with the most a call can cost reserved first; 30 taps a minute per college; a 30-day cache. A method over 4,000 characters cannot be sent (a rewrite of its first part would replace all of it).

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| The Anthropic API key and the provider-side spend limit | Not set: the feature says "AI unavailable" until the key is in the server's environment | Needed before AI help is switched on (dev with Phase 0B) |
| The ₹500 warning to the principal | The budget stop at ₹1,000 works; the warning needs announcements | Phase 10 (announcements) |
| Cache hits and the daily limit | A text served from the cache does not count against the 5 a day | Count every tap |
| Re-encoding photos on the server | Metadata is removed by rewriting the file's structure; the picture is not re-encoded | Re-encode with an image library (sharp) when the build trusts it |
| Thumbnails | One 2048 px picture per photo, shown smaller by the browser | Server-made thumbnails with sharp, to save mobile data |
| A first name that is a cooking word (ADR-0007 amendment) | Decided 5 Dec 2026, built in Phase 6: every name part is sent as a placeholder and put back in the answer, so nothing personal is sent and the word is not lost | (decided) |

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

**Round 1** (reviewer agent, 5 Dec 2026): FAIL with 14 findings. All fixed, each server fix with a test that fails on the old code (9 integration, 2 unit):

| # | Finding | Fix |
|---|---|---|
| 1 | A resent ingredient table (first answer lost) added new lines twice | New lines get a UUIDv7 on the phone and the server inserts by it; one sender per record at a time, across tabs (Web Locks), reading the outbox under the lock |
| 2 | The editor matched the server's answer to its lines by position, so a line removed elsewhere shifted ids and locked the table; lines added elsewhere could be removed | Matched by id; lines removed elsewhere drop, lines added elsewhere are shown; "known" is only what this copy has shown, restored from the waiting table's own list |
| 3 | Photos could be added to a submitted record, and after the window without a late flag; a submit could go before its photos | The draft and the window are checked under the record's lock on ask and on upload; changes, then photos, then submit; the submit button waits while photos wait |
| 4 | Replay treated every error as final, so photos and queued submits were lost | A photo is set aside only on 400, 404, 409, 413 or 415; a submit is dropped only on a 400; anything else is tried again. Sending starts from the signed-in frame |
| 5 | Signing out deleted unsent work | Sign-out sends first, warns if anything is left, and deletes only after the server has ended the session |
| 6 | One person's data stayed on the phone and was replayed under the next | The phone remembers its owner and is emptied for anyone else; the copies go when a session ends (PRIVACY.md section 8) |
| 7 | The server did not remove all metadata | Walks every scan, drops APPn and comments wherever they sit, keeps nothing after the end marker |
| 8 | Parallel taps passed the AI daily limit and budget | Checked under a per-college lock with the most a call can cost reserved first; 30 taps a minute per college |
| 9 | Names and URNs could reach the AI provider | The student's name, its parts and URN, and the college's names and host are stripped (whole words, any case); the test puts each in the text |
| 10 | A long name, a photo sent twice at once, or two upload confirmations gave a 500 or double events | The sign-off name fits its column; the ask inserts on conflict and re-reads; the upload locks the row and acts only on a pending photo |
| 11 | "Improve my method" cut a long method to 4,000 characters and offered that as the whole | The button is off over 4,000 characters, with the reason; the full text is sent |
| 12 | Unfinished uploads used up the photo limit for good | Pending photos count only while their upload address lives |
| 13 | Photos stayed in the browser cache for a day after sign-out | `private, no-cache` with an ETag |
| 14 | Media ids were UUIDv4; rule 7 kept only the text; the 6 MB JPEG parser applied to every route; a lost PATCH answer made the student's own text a conflict | UUIDv7 on server and phone; refused changes keep the header values and lines; the parser takes only the upload route; the next save carries a hash of the unanswered text and the server matches it |

The two-browser QA step is now a browser test (`e2e/two-phones.spec.ts`). Writing it found one more fault, fixed with unit tests: after a save, a line not changed on this phone kept its old values on screen when the server held another phone's newer edit, and this phone's next save wrote the old values back. The editor now takes the server's line for any line it has not changed since sending. Still not met: the WebKit offline suite (Phase 0B, real phones). Met on 28 Dec 2026 (audit A36): `e2e/offline-records.spec.ts` runs in WebKit in CI (`iphone-offline`), without its photo step, which a private WebKit session cannot keep; real phones remain.

Also fixed while there: `schema.sql` no longer carries pg-boss's dated partitions, which made CI see drift each day.

**Round 2** (5 Dec 2026): the 14 fixes hold; FAIL on 5 smaller findings, two caused by round-1 fixes. CI's Semgrep also flagged the name-stripping pattern. All fixed:

| # | Finding | Fix |
|---|---|---|
| 1 | Without file storage, a photo waited for ever and blocked Submit (from the round-1 retry rule) | "Storage unavailable" counts as a final answer: the photo is set aside with the reason, and Submit goes on. Browser test with the answer faked |
| 2 | Asking again for an expired pending photo skipped the limit | The limit is checked again (not counting the photo itself) and the photo counts from then. Integration test |
| 3 | The background sender could overwrite a newer outbox write from the editor with the copy it read | A step is cleared only if it is still the one sent; every other write starts from what is in the outbox now. No automated test: the timing cannot be forced in a browser test, and the outbox code needs IndexedDB, which the unit tests do not have |
| 4 | A kept photo was answered "submitted" after the record was submitted elsewhere, and set aside on the phone | A kept photo is answered as kept before the draft is required. Integration test |
| 5 | Name parts that are also cooking words (Basil, Kesar) were stripped from the method | The full name always goes; a part that is a word of the college's catalogue stays. Integration test |
| CI | Semgrep: a pattern built from data (the name-stripping) | Not a risk: every special character is escaped and the pattern has no repetition, so it matches in linear time; marked with the reason |

The new server tests fail on the round-2 code and pass now.

**Round 3** (5 Dec 2026): PASS. The reviewer's notes, none blocking:

- A first name that is also a catalogue word ("Basil") is sent when written alone; the full name and other parts never are. Recorded as an amendment to ADR-0007 and listed for Kishan above.
- One narrow case can still record the device's own text as a conflict revision: the editor writes a newer patch while the background sender's own patch goes unanswered. Nothing is lost (the text is kept as a revision). Noted for Phase 6, which builds the screen for earlier versions.
- A photo set aside on a record that is now submitted cannot be removed from that screen (the read-only view has no photo card). It stays on the phone until sign-out, which warns and offers to delete it. Noted for Phase 6.
