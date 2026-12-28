# Data Processing Agreement (template)

> **DRAFT — LAWYER REVIEW REQUIRED.** A starting structure for a lawyer, not a contract. Text in [square brackets] must be filled in or drafted.

Between **[College legal name]**, [address] ("the College", the Data Fiduciary) and **[KodSpot legal name]**, [address] ("KodSpot", the Data Processor).

Effective date: [date].

## 1. Purpose

KodSpot provides the Praxis app to the College. In doing so it processes personal data on the College's behalf. This agreement sets out how, under the Digital Personal Data Protection Act, 2023 and its Rules.

## 2. What is processed

Annex A lists the people concerned, the kinds of data, the purposes and the retention periods.

## 3. The College's instructions

- KodSpot processes personal data only on the College's documented instructions: this agreement, the settings the College chooses in the app, and written requests from the College's named contact.
- If KodSpot believes an instruction breaks the law, it tells the College before acting.

## 4. KodSpot's duties

1. **Confidentiality.** Everyone with access is bound to confidentiality.
2. **Security.** KodSpot applies the measures in Annex B and keeps them at least as strong.
3. **Sub-processors.** KodSpot uses only those in Annex C. It tells the College [30] days before adding or replacing one, and the College may object.
4. **Location.** Data is stored as set out in Annex C. KodSpot does not move it elsewhere without the College's written agreement.
5. **Rights requests.** KodSpot gives the College the tools and help to answer requests for access, correction and erasure, and grievances, within the legal time.
6. **Breaches.** KodSpot tells the College without delay after becoming aware of a personal data breach, with what it knows, and keeps the College informed so the College can meet its duties to affected people and the Data Protection Board. [Lawyer: state hours.]
7. **Children.** KodSpot provides the consent ledger and the locks described in Annex A. It does not track, profile or advertise to any user.
8. **No other use.** KodSpot does not use the data for its own purposes, and does not sell or share it.
9. **Records and audits.** KodSpot keeps records of its processing and gives the College the information it reasonably needs to check compliance. [Lawyer: audit rights and limits.]
10. **End of service.** On termination KodSpot returns the data in a common format and then erases it, within [n] days, unless the law requires it to be kept.

## 5. The College's duties

1. To have a lawful basis for the processing and to give people the privacy notice.
2. To collect parents' consent for students under 18 where it is needed, and to record it in the app.
3. To keep people's details accurate and to manage who has accounts and permissions.
4. To name a privacy contact and to answer rights requests and grievances.
5. To notify affected people and the Data Protection Board of a breach, with KodSpot's help.

## 6. Liability and indemnity

[Lawyer to draft.]

## 7. Term and termination

This agreement runs for as long as KodSpot processes personal data for the College. [Lawyer to align with the service agreement.]

## 8. Law and disputes

Governed by the laws of India. [Lawyer to add jurisdiction and dispute process.]

---

## Annex A: Processing details

| Item | Detail |
|---|---|
| People concerned | Students (some under 18), professors, the principal |
| Data | Name, college email, URN, batch; date of birth for those under 18; lab records; dish photos; attendance; ratings, marks and feedback; device identifier; sign-in and security data; consent records; optional selfie and inside-or-outside location result |
| Purposes | Recording and assessing practical work; attendance; account security; optional sharing and showcase with consent |
| Retention | Student records until course end plus one year; after any erasure, a locked copy of the main data for one more year; selfies 7 days; logs about 13 months; backups 35 days. Full schedule: `docs/PRIVACY.md` section 7 |
| Protections for under-18s | Optional features off by default. The College chooses, by a setting that is off by default, whether a parent's letter is needed: without it, the student turns each one on; with it, each stays off until a letter that allows it is recorded, and the student can still turn it off; date of birth deleted at 18; no tracking, profiling or advertising |

## Annex B: Security measures

- Each college's data is separated in the database by row-level security.
- Encryption in transit and at rest; encrypted backups with restore tested monthly.
- Access by role, with multi-factor sign-in for staff; every sensitive change is logged in a tamper-evident audit log.
- No open inbound ports on the server; network protection by Cloudflare.
- Logs kept in India for at least one year.
- Full description: `docs/SECURITY.md`.

## Annex C: Sub-processors and locations

| Sub-processor | Service | Location |
|---|---|---|
| Amazon Web Services | Server, disk, file storage, email | India (Mumbai) |
| Cloudflare | Network security, bot check, forwarding of mail sent to the support and privacy addresses | Global network. Carries traffic and stores no files. |
| Hostinger | KodSpot's mailbox, where that forwarded mail arrives | EU |
| Anthropic | Rewriting method text on request; no personal data sent | Outside India |
| Google, Apple, Mozilla | Push notification delivery | Outside India |
| [Brevo] | [Fallback email, only if switched on] | [EU] |
