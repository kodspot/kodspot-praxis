# Phase 8 report: attendance (J6)

5 Dec 2026. Branch `phase-8-attendance`. Synthetic data only.

## Result

A professor opens attendance for a session from the session sheet. Their screen shows a QR code that changes every 5 seconds, with six digits under it, made in the browser from the window's secret and the server's clock. A student sets up their phone once: the app makes a key that never leaves the phone. They then scan the code, or type the six digits if the camera cannot read the screen, and are marked present. Each scan is signed with that phone's key. The professor's roster updates live. A code more than 10 seconds old, from another class or after closing is refused. So are another student's phone, a second phone and a student of another class, each with a plain message. A professor changes an entry by hand with a reason; the change is audited and shown in the entry's history. The college's options are a recent fingerprint, face or screen-lock check, a location check that keeps only inside or outside, and a selfie for students who agree. When an option is not met, the entry gets a flag for the professor.

| J6 criterion (SPEC.md) | Evidence |
|---|---|
| J6.1 A window shows a QR code that changes every 5 seconds | Unit: the code changes at each 5-second step and matches on both sides. API: one open window per session, given back when opened again; only the batch's professors and the principal. Browser: the code on the professor's screen |
| J6.2 A scan on the bound phone marks the student present; the roster updates live | API: marked present by the QR code and by the six digits; the live roster (server-sent events) carries both students and ends when the window closes. Browser: "1 of 1 present" appears on the professor's screen after the student's scan |
| J6.3 A code over 10 seconds old or from another window is refused; a repeat scan changes nothing | Unit: accepted at every point of the current and previous step, refused 10 and 15 seconds later, from the future, from another window, with another secret. API: an old code and another window's code refused; a second scan gives back the first time. Browser: a code typed 15 seconds later is refused |
| J6.4 An unbound phone, or one bound to another student, is refused with a clear message | API: another student's phone ("This phone is set up for another student"), a second phone of one's own ("Scan from the phone you set up"), no phone ("Set up this phone first"); a phone set up again after a release is flagged; a student of another class refused |
| J6.5 After closing, scans are refused | API and browser |
| J6.6 Correction by hand with a reason, audited, in the history | API: the reason is required; the history has the scan and the change with its reason; the audit has the old and new status; a student who never scanned can be marked by hand. Browser: a change to Late and its history |
| J6.7 The selfie only with consent; others marked without and flagged | API: without consent, marked and flagged, nothing kept; with consent, kept with a 7-day deletion date |
| J6.8 The location keeps only inside, outside or unknown | API: unknown without consent, inside nearby, outside 2 km away; no coordinate in any stored row |
| J6.9 Attendance for outside-activity sessions | API and browser (the browser test uses one) |

## Evidence

`pnpm test:all` on 5 Dec 2026 (the integration layer run again after the student's exact permission list in one test gained `attendance.scan`), and `pnpm load:attendance`:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            62 tests
PASS  Integration    190 tests
PASS  Browser         55 tests (phone, laptop, offline, performance)
PASS  Load             1 test (100 scans in 29.7 s, p95 18 ms)
```

First-load JavaScript: 169.1 KB compressed (budget 170 KB). The two attendance screens are their own chunks; ZXing's WebAssembly (946 KB) loads only on a phone without its own QR reader, and is not precached.

### Browser QA script (PLAN.md Phase 8)

| Step | Result |
|---|---|
| Open a window on a laptop and scan from two phones | Browser test: one professor page and one student page (both projects); API test with two students and the live roster |
| Photograph the code and scan the photo 15 seconds later | Browser and unit tests (refused) |
| Sign in to a student's account on a second phone and scan | API test ("Scan from the phone you set up") |
| Close the window and scan | Browser and API tests |
| Correct an entry | Browser and API tests |
| (Exit criterion) 100 scans in 30 seconds | `pnpm load:attendance`: 100 students, each with their own key, scanning over HTTP across 30 s: all accepted, median 10 ms, p95 18 ms (target under 800 ms). CI runs it |

## How it works

- **The code** (`packages/shared/src/attendance.ts`): HMAC-SHA256 of the window and the 5-second step. The QR code carries the window, the step and 12 bytes of the HMAC; the six digits are the HMAC truncated as in TOTP. The server accepts this step and the one before.
- **The phone** (`apps/web/src/attendance.ts`): an ECDSA P-256 key made with Web Crypto, not extractable, kept in its own IndexedDB store, which sign-out does not clear. The server keeps the public key (JWK) and its RFC 7638 thumbprint. Each scan is signed over the code and the time.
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

Pending.
