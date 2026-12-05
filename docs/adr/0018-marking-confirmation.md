# ADR-0018: Confirming it is the professor, once per marking run

Status: Accepted (Kishan, 5 Dec 2026). Narrows SECURITY.md section 2 for marks sign-off.

## Context

SECURITY.md section 2 asked for a passkey or code check in the last 10 minutes before every marks sign-off. Built that way (Phase 6), a professor marking a class for an hour would confirm about six times. Kishan asked for a check that stops someone else from using an open screen, without asking all the time, and for fingerprint or face to be the quick way.

## Decision

- **Signing a review off** needs the professor to have confirmed it is them: once when marking starts, then again only after 10 minutes without a sign-off, and at least every 2 hours. In the API: the session's last passkey or code check is under 10 minutes old, or it is under 2 hours old and this professor signed a review off since that check, in the last 10 minutes.
- **Changing a signed-off review** keeps the strict rule: a check in the last 10 minutes, and a reason.
- **The quick way is a passkey**: the phone's or laptop's fingerprint, face or screen lock. An authenticator code works too. The prompt says so, and says it will not ask again while marking goes on.
- **Signing in** is unchanged: email and password, or a passkey (fingerprint or face). Staff also have a second factor (SECURITY.md section 2).

## Alternatives considered

- **A check before every sign-off (10-minute window).** Safest, and the most interruptions for a long marking session.
- **A check only for changes after sign-off (SPEC J7.5's minimum).** No interruptions, but anyone at an unattended open screen could sign marks off.

## Consequences

- Someone at a professor's unattended screen cannot sign off once 10 minutes pass without marking, and nobody marks for more than 2 hours on one check.
- The rule reads the professor's own recent sign-offs (`assessments.signed_off_at`), so a sign-off from another of their devices also keeps marking going; each device still needs its own check within the 2 hours.
