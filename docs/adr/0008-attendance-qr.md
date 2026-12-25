# ADR-0008: Attendance QR design

Status: Accepted (Kishan, 3 Dec 2026)

## Context

The professor shows a QR code and the whole class scans it. The design must resist a forwarded photo of the code and shared logins. A selfie step is optional and off by default. A location check is optional. Students are on Android and iPhone PWAs, where Bluetooth and NFC are not available to web apps.

## Decision

**The code.** `window id + time step + HMAC-SHA-256(window secret, window id and step)`. The step changes every 5 seconds (tenant setting). The server accepts the current and the previous step only, so a code lives at most 10 seconds. The professor's screen computes codes locally from the per-window secret, so a network blip does not freeze the class. The server verifies against its own clock. The window secret is stored encrypted.

**Device binding.** Each student has one bound device. The app creates a non-exportable P-256 key on the phone with WebCrypto and registers its public key once. Every scan is signed with it. One device per student and one student per device. Re-binding needs staff approval or a cool-down, and is audited.

*Correction (audit A31, 25 Dec 2026):* the binding is per browser key, not per phone. The key lives in one browser's storage, so a second browser on any phone can be set up for an account that has no key yet, or after a release, and nothing ties the key to the student's own hardware. The roster therefore marks every key set up in the last 14 days ("New device since <date>"), besides the 7-day flag after a release, for the professor to weigh against who is in the room.

**Options per tenant.**

| Option | Default | Note |
|---|---|---|
| Fingerprint or face check at scan | On | A passkey sign-in with user verification in the last 10 minutes; registering a passkey does not count (audit A31). Makes shared logins harder, but a passkey the borrower registered on the account passes it too: the roster mark and the passkey-added email are the other controls. A student without it is marked and flagged. |
| Location check | Off | Stores only inside, outside or unknown. Never coordinates. Needs consent. A hint, not proof: the phone reports its own position (audit A90). |
| Selfie | Off | Needs consent, and a parent letter for a minor. Deleted after 7 days. No face matching. |

**Flags, not silent blocks.** The professor sees a live roster and count, with flags for: scanned after close, location outside or unknown, device re-bound in the last 7 days, no fingerprint or face check.

**Scanning.** The built-in BarcodeDetector on Android. A WebAssembly decoder on iOS, where the built-in one is not enabled.

**Corrections.** A professor can correct any entry by hand with a reason. Each correction is audited.

## Alternatives considered

- **A static QR.** Can be forwarded.
- **Bluetooth or NFC.** Not available to iOS web apps.
- **Location only.** Indoor accuracy is poor and it needs a permission.
- **Face matching.** Biometric processing of minors. Rejected outright.

## Consequences

- **Typed digits:** for a phone whose camera cannot read the code, the six digits under it are accepted too, for a window open for one of the student's classes. Six digits are easy to pass on by message within their 10 seconds, so a typed entry is marked `typed_code` on the roster, like the other flags, for the professor to weigh (review, 6 Dec 2026). The device signature still has to match, so the forwarded digits only work on the absent student's own phone.
- **Known limit:** a live video relay of the professor's screen to a student at home passes every check. The location check is a hint only: the coordinates come from the phone, and a script can send the college's (audit A90, 25 Dec 2026). The professor's headcount against the live count is the last control.
- Scanning needs network. The offline fallback is manual marking.
- Clearing browser storage or reinstalling loses the device key, so re-binding must be quick for the professor to approve.
- A passkey may sync across a person's own devices. That is why binding uses a separate key and the passkey is only the user check.
