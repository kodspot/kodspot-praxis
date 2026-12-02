# ADR-0012: Children's data

Status: Accepted (Kishan, 3 Dec 2026). Legal points await a lawyer.

## Context

Students join after 12th standard, so first-years are often 17. Under the DPDP Act a child is anyone under 18, and processing a child's data needs a parent's verifiable consent, with exemptions. The college has agreed to collect signed parent letters on paper. The system must support minors and adults, lock optional features for a minor without parental consent, and unlock them at 18 with the student's own consent.

Checked on 3 Dec 2026 against a published copy of the DPDP Rules 2025:

- Rule 12 with the Fourth Schedule, Part A, exempts an educational institution from the parental-consent and no-tracking duties where processing is tracking and behavioural monitoring for its educational activities or for the safety of enrolled children.
- Rule 10 lets the fiduciary check that a parent is an identifiable adult using reliable identity and age details it already holds.

## Decision

- **Date of birth** is collected when a student is created and **stored only if the student is under 18**, with the date they turn 18. A nightly job clears it on that date.
- **Core teaching use** (records, attendance, marks) runs for minors under the exemption.
- **Hedge:** one tenant setting, off by default, requires the parent letter even for core use. If the lawyer reads the exemption narrowly, the college switches it on and no code changes.
- **Optional purposes** (social sharing, showcase with name, selfie at attendance, location check) each need a consent-ledger entry. For a minor they are locked until the principal records the parent letter.
- **Recording a letter:** the date on the letter, a tick that the college matched it to its admission record, the purposes ticked, and an optional scan stored in S3 Mumbai.
- **Withdrawal** takes effect at once. A parent withdraws through the college.
- **At 18:** the student is asked to confirm each optional purpose personally. Proposed rule: a purpose not confirmed within 30 days counts as withdrawn.
- **One check:** `hasConsent(user, purpose)`, called from `can()`.
- **Never:** face matching, ad tracking, or storing location coordinates.

## Alternatives considered

- **Refuse accounts for under-18s.** Excludes most first-years.
- **Digital parent consent with DigiLocker or a parent account.** Allowed by Rule 10, but far more to build, and the college already collects paper letters.
- **Treat every student as a minor.** Locks optional features for adults without need.

## Consequences

- The parent-letter template lists core use and each optional purpose as separate tick boxes, so one letter covers either legal reading.
- Whether the paper letter counts as "verifiable", and whether the exemption covers all core use, are questions for the lawyer (`docs/PRIVACY.md` section 11).
- Optional features cannot be assumed present. Every screen that offers one must handle the locked state.
