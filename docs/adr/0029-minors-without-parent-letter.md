# ADR-0029: A parent's letter for a minor's optional features is the college's choice, off by default

Status: Accepted (Kishan, 15 Dec 2026, after being told of the DPDP Act section 9 risk).

## Context

Until now (J1.8), a student under 18 could use every core feature, but each optional one (sharing to social media, their name on the showcase or a shared picture, a photo of themselves, the selfie and location checks at attendance) stayed locked until the principal recorded a parent's letter covering it. Kishan asked on 15 Dec 2026 that under-18 students not be restricted in anything. India's Digital Personal Data Protection Act 2023, section 9, asks for verifiable consent of a parent before processing a child's personal data; the college is the Data Fiduciary and decides how it meets that.

Kishan was shown both choices with the risk named, and chose to remove the locks.

## Decision

- **A college setting**, `privacy.minor_parent_letter`, decides whether a minor's optional features wait for a parent's letter. Default **off**: a student under 18 turns each optional feature on with their own consent, as an adult does.
- **On**, everything is as before (J1.8, J9.3): each optional feature waits for a letter that covers it, and the student's own switch-off still stands.
- The principal changes it in Settings, after a fresh passkey or code check; each change is audited with the old and new value. The screen names the DPDP Act and asks the college to check with its adviser.
- Nothing else changes: the student's own consent is still asked for each purpose; a date of birth is still kept only while the student is under 18; parent letters can still be recorded; the "Under 18" mark stays on the people list.
- A student added without a date of birth answers once at first sign-in: their date, or that they are 18 or over.

## Consequences

- The college carries the legal choice. `docs/PRIVACY.md` lists it among the questions for the college's adviser; turning the setting on restores the stricter rule at once, for every minor. One thing is lost when it is turned on: a photo of themselves that a student under 18 added on their own consent stops showing at once and is deleted that night, unless a parent's letter covers it; turning the setting off again does not bring it back. The settings screen says so.
- Tests that prove the letter rule now turn the setting on; new tests prove the default.

## Alternatives

- **Keep the letter for the three riskiest features only.** Offered to Kishan; not chosen.
- **Remove the letter rule from the code.** Rejected: a setting keeps the stricter rule one switch away if the college's adviser asks for it.

## Amendment (audit A78, 28 Dec 2026)

A share card never names a student under 18, with the setting on or off: their own consent shares the dish and, on reviewed work, the college, never their name (as `docs/SECURITY.md` and `docs/PRIVACY.md` promise). It is counted from the date of birth on the college's day, not from the setting. Decided by Kishan.
