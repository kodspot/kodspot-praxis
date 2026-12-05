# Phase 8 report: attendance (J6)

5 Dec 2026. Branch `phase-8-attendance`. Synthetic data only.

## Result

A professor opens attendance for a session from the session sheet. Their screen shows a QR code that changes every 5 seconds, with six digits under it, made in the browser from the window's secret and the server's clock. A student sets up their phone once: the app makes a key that never leaves the phone. They then scan the code, or type the six digits if the camera cannot read the screen, and are marked present. Each scan is signed with that phone's key. The professor's roster updates live. A code more than 10 seconds old, from another class or after closing is refused. So are another student's phone, a second phone and a student of another class, each with a plain message. A professor changes an entry by hand with a reason; the change is audited and shown in the entry's history. The college's options are a recent fingerprint, face or screen-lock check, a location check that keeps only inside or outside, and a selfie for students who agree. When an option is not met, the entry gets a flag for the professor.

| J6 criterion (SPEC.md) | Evidence |
|---|---|
| J6.1 A window shows a QR code that changes every 5 seconds | Unit: the code changes at each 5-second step and matches on both sides. API: one open window per session, given back when opened again; only the batch's professors and the principal. Browser: the code on the professor's screen |
| J6.2 A scan on the bound phone marks the student present; the roster updates live | API: marked present by the QR code and by the six digits; the live roster (server-sent events) carries both students and ends when the window closes. Browser: "1 of 1 present" appears on the professor's screen after the student's scan |
| J6.3 A code over 10 seconds old or from another window is refused; a repeat scan changes nothing | Unit: accepted at every point of the current and previous step, refused 10 and 15 seconds later, from the future, from another window, with another secret. API: an old code and another window's code refused; a second scan gives back the first time. Browser: a code typed 15 seconds later is refused |
| J6.4 An unbound phone, or one bound to another student, is refused with a clear message | API: another student's phone ("This phone is set up for another student"), a second phone of one's own ("Scan from the phone you set up"), no phone ("Set up this phone first"); a phone set up again after a release is flagged; a student of another class refused. Browser: the professor releases a lost phone with a reason, and the student's screen asks to set up a new one |
| J6.5 After closing, scans are refused | API and browser |
| J6.6 Correction by hand with a reason, audited, in the history | API: the reason is required; the history has the scan and the change with its reason; the audit has the old and new status; a student who never scanned can be marked by hand. Browser: a change to Late and its history |
| J6.7 The selfie only with consent; others marked without and flagged | API: without consent, marked and flagged, nothing kept; with consent, kept with a 7-day deletion date, seen only by the class's professors and the principal (each view audited, never cached); a photo that cannot be read is flagged |
| J6.8 The location keeps only inside, outside or unknown | API: unknown without consent, inside nearby, outside 2 km away; no coordinate in any stored row |
| J6.9 Attendance for outside-activity sessions | API and browser (the browser test uses one) |

## Evidence

`pnpm test:all` on 5 Dec 2026 after review round 2, and `pnpm load:attendance`:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            63 tests
PASS  Integration    197 tests
PASS  Browser         55 tests (phone, laptop, offline, performance)
PASS  Load             1 test (100 scans in 29.7 s, median 16 ms, p95 22 ms)
```

First-load JavaScript: 168.8 KB compressed (budget 170 KB). The two attendance screens are their own chunks; ZXing's WebAssembly (946 KB) loads only on a phone without its own QR reader, and is not precached.

### Browser QA script (PLAN.md Phase 8)

| Step | Result |
|---|---|
| Open a window on a laptop and scan from two phones | Browser test: one professor page and one student page (both projects); API test with two students and the live roster |
| Photograph the code and scan the photo 15 seconds later | Browser and unit tests (refused) |
| Sign in to a student's account on a second phone and scan | API test ("Scan from the phone you set up") |
| Close the window and scan | Browser and API tests |
| Correct an entry | Browser and API tests |
| (Exit criterion) 100 scans in 30 seconds | `pnpm load:attendance`: 100 students, each with their own key, scanning over HTTP across 30 s: all accepted, median 16 ms, p95 22 ms (target under 800 ms). CI runs it |

## How it works

- **The code** (`packages/shared/src/attendance.ts`): HMAC-SHA256 of the window and the 5-second step. The QR code carries the window, the step and 12 bytes of the HMAC; the six digits are the HMAC truncated as in TOTP. The server accepts this step and the one before.
- **The phone** (`apps/web/src/attendance.ts`): an ECDSA P-256 key made with Web Crypto, not extractable, kept in its own IndexedDB store, which sign-out does not clear. The server keeps the public key (JWK) and its RFC 7638 thumbprint. Each scan is signed over the code; the phone's time in it is not trusted.
- **The secret** is sealed with AES-256-GCM under a key derived from `DATA_ENCRYPTION_KEY` (ADR-0008), bound to the window, and cleared when the window closes, is found past its time, or was sealed under an earlier key (the window is then closed, so a key rotation never blocks a class).
- **The scanner** uses the phone's own QR reader where there is one, and ZXing compiled to WebAssembly (served from the app's own site, never a CDN) on phones without one, such as iPhones.
- **Data** (migration `20261205150000_attendance`): `user_devices`, `attendance_windows`, `attendance_entries`; permissions `attendance.manage` and `attendance.scan`; seven college settings.

## Decisions for Kishan

| Point | What is built | Alternative |
|---|---|---|
| The six digits under the code | Built, as a way in for a student whose camera cannot read the screen; the same 10-second rule applies | QR code only |
| Fingerprint or face at the scan | On by default (SPEC D15); without a recent check the student is still marked, with a flag, because not every student has a passkey | Refuse scans without the check |
| A student's second phone | Staff release the old one (audited); then the student sets up the new one, flagged "new phone" for 7 days | Also a self-service release after a cool-down |
| The load test | A Node test over HTTP against the API and database (100 signed scans in 30 s), in CI | k6 against the deployed stack, with the whole-class run before go-live (TEST_PLAN; Phase 13) |
| The college's location | Three settings (latitude, longitude, radius); no screen yet to set them | A map picker on the settings screen |

## Deferred, and where it went

| Item | Why | Where |
|---|---|---|
| A settings screen for the attendance options and the college's location | The defaults work (fingerprint or face on, location and selfie off); the settings exist | With the principal's settings, Phase 13 |
| Deleting selfies after 7 days | `delete_after` is set; the retention engine deletes | Phase 12 |
| The camera path in an automated test | Browsers under test have no camera; the typed digits use the same check | Real phones, Phase 0B |
| Installed-app camera permission on iOS | Needs an iPhone | Phase 0B |

## Not checked

- Real phones, the camera reading a real screen, iOS: Phase 0B.
- The live roster through Cloudflare (it sends `x-accel-buffering: no`); dev is Phase 0B.

## Review

### Round 1: FAIL, 12 findings, all addressed

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | The professor's screen took the gap between clocks when the code first drew, not when the server answered; a refetch did not replace the window it knew | The gap is taken as each answer arrives; the screen follows the roster's window after a refetch | Browser test |
| 2 | A selfie of up to 2048 px could pass the scan's size limit, and one that could not be read or kept was dropped without a word | The phone sends 720 px at quality 0.7 (about 60 KB). The server reads it before writing the entry; one that cannot be read or kept is flagged `no_selfie` | API: an unreadable photo is marked present and flagged |
| 3 | No way for a professor to see a selfie | `GET /api/attendance/entries/:id/selfie`: the class's professors and the principal only, `private, no-store`, each view audited (`attendance.selfie_viewed`); a Selfie button in the roster | API: seen by the professor; 404 for another class's professor; 403 for a student; one audit row |
| 4 | No screen to release a phone | Release phone in each roster row, with a reason | Browser: released, and the student's screen asks to set up a phone again |
| 5 | DATA_MODEL: missing PII rows, phone retention, the user-agent label, a selfie row that could not be deleted | Rows for `corrected_by`, `correction_reason` (may mention health), `opened_by`, `secret_encrypted`, the device fields; phone kept while an entry refers to it; `label` removed from the table, API and app; the selfie key is set to null when its row is deleted | Migration (not yet on `main`, so changed in place) |
| 6 | The window secret was stored in plain, against ADR-0008 and SECURITY.md section 8 | AES-256-GCM with a key derived (HKDF) from `DATA_ENCRYPTION_KEY`, bound to the window id. `DATA_ENCRYPTION_KEY` is required outside local; the PC falls back to `AUTH_SECRET`. A window past its time is closed and its secret cleared at the next open, roster or scan | API: 60 bytes stored, not the secret; cleared after it runs out. Unit: the key is required in prod |
| 7 | The scan limit counted per session, so signing in twice doubled it | 10 a minute per student, in the scan handler, on top of the per-session limit. `shortcut:` it counts in one process; Postgres or Valkey with a second API instance | API: the 11th scan, from a second sign-in, is refused (429) |
| 8 | The phone's clock was trusted (signed within 60 s) | Dropped: only the server's clock counts; the code's 10 seconds bound a signed scan | API: a phone an hour behind is marked |
| 9 | A repeat scan said "present" whatever the entry now says | It says the entry's status | Student screen |
| 10 | The QR reader took any 36 characters of hex and dashes as a window id | A real UUID only | Unit test, failing first on the old pattern |
| 11 | The student's screen had no error state when the privacy choices failed to load | An error state with retry | Student screen |
| 12 | `.claude/settings.json` gained allow rules | No change: Kishan asked for them (`/fewer-permission-prompts`, read-only commands), and Kishan removed the `git push` prompt himself | — |

Tests for 2, 3, 6, 7 and 8 were written with the fixes; the schema change meant the old code could not run against them.

### Round 2: FAIL, 2 new findings, both fixed

The 12 round-1 findings were confirmed fixed.

| # | Finding | Fix | Evidence |
|---|---|---|---|
| 1 | A selfie stayed viewable after consent was withdrawn | The selfie route checks the student's consent as it stands. A withdrawal, by the student or a parent's letter, sets the student's selfies due for deletion now | API: withdrawn, then 404 and `delete_after` passed; failed first |
| 2 | After a `DATA_ENCRYPTION_KEY` rotation, an open window answered errors until it ran out, and blocked typed codes for the class's other windows | A window whose secret no longer opens is closed when next used; the roster loads and the window can be opened again | API: a window sealed under another key; typed digits for another window, the roster and opening again all work; failed first (and broke the scan-limit test, as the reviewer said) |

CI's Semgrep scan also flagged the AES-GCM decipher for not pinning the tag length. The tag is always read as 16 bytes, so no shorter tag could be passed, but the length is now pinned as well.

### Round 3: PASS

Both round-2 findings were confirmed fixed, and nothing new was found. The reviewer noted that selfies past `delete_after` are deleted by the retention job of Phase 12; until then the view route already refuses them.
