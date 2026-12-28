# Privacy and India compliance

What the law asks, what we build for it, and what a lawyer still has to decide. This is an engineering document, not legal advice. Last updated 3 Dec 2026.

## 1. Roles (assumption, lawyer to confirm)

- The college is the **Data Fiduciary**. It decides why and how student and staff data is used.
- KodSpot is the **Data Processor**. It needs a signed Data Processing Agreement with the college (`docs/legal/data-processing-agreement.md`).
- The data sits in KodSpot's AWS and Cloudflare accounts.

Core DPDP duties apply from mid-May 2027, 18 months after the Rules were notified in November 2025 (date from commentary, not re-checked against the gazette). We build ready now.

## 2. What the law asks and what we build

Rule text marked ✔ was checked on 3 Dec 2026 against a published copy of the DPDP Rules 2025. The rest is from the Act or from memory and must be checked by the lawyer.

| Duty | Source | What we build |
|---|---|---|
| Itemised notice before collection | DPDP Act s.5 | A notice screen at first sign-in listing each data item, each purpose, how to withdraw consent and how to complain. Versioned. The acknowledgement is a ledger entry. |
| Consent per purpose, as easy to withdraw as to give | Act s.6 | Consent ledger with one entry per purpose. Withdrawal is one tap and takes effect at once. |
| Verifiable parental consent for a child | Act s.9; Rule 10 ✔ | The parent-letter workflow in section 5. Rule 10 allows relying on identity and age details the fiduciary already holds. |
| Exemption for educational institutions | Rule 12 and Fourth Schedule, Part A ✔ | Core teaching use for minors relies on this. It covers tracking and behavioural monitoring for educational activities or safety. |
| Reasonable security safeguards | Rule 6 ✔ | Encryption, access control, logs with monitoring, backups, processor contract. See `docs/SECURITY.md`. |
| Keep logs for one year | Rule 6(e) ✔ | Logs kept 400 days. |
| Tell affected people of a breach without delay | Rule 7(1) ✔ | In-app and email notice with the five required points. See `docs/INCIDENT_RUNBOOK.md`. |
| Tell the Board without delay, and in detail within 72 hours | Rule 7(2) ✔ | Incident runbook timeline and templates. The college, as fiduciary, files. KodSpot supplies the facts. |
| Warn 48 hours before erasure at the end of retention | Rule 8(2) ✔ | The retention engine notifies each person at 30 days and again at least 48 hours before erasing. |
| Keep personal data and logs at least one year from processing | Rule 8(3) ✔ | A locked archive for 365 days after an erasure (Kishan, 10 Dec 2026): section 7. What it holds is question 16 in section 11 |
| Publish a privacy contact | Rules (not re-checked) | The grievance and contact page, linked from every screen's footer. |
| Rights: access, correction, erasure, grievance | Act ss.11 to 13 | Rights requests, section 6. |
| Answer grievances within 90 days | Rule 14(3) ✔ | Each request gets a due date 90 days out and alerts before it. |
| Publish how to exercise rights | Rule 14(1) ✔ | The same page explains the steps and what identifier is needed. |
| Report cyber incidents within 6 hours | CERT-In Directions, April 2022 | Incident runbook. |
| Keep ICT logs 180 days, in India | CERT-In Directions | Logs stay on the Mumbai VM and in S3 Mumbai. |
| Synchronised clocks | CERT-In Directions | chrony on the VM, using the AWS time service and Indian NTP servers. |

## 3. Purposes

| Purpose | Data | Basis | Who decides |
|---|---|---|---|
| Teaching and assessment: records, attendance, marks | Identity, academic, dish photos, device key | Education | College |
| Running accounts securely | Contact, secrets, device, logs | Security | College and KodSpot |
| Social sharing | A picture of the student's dish, made on request and not kept; their name on it only if they choose and are 18 or over (the parent's letter does not cover a name); the caption never reaches the server; a log of each share (platform, design) | Consent; for a student under 18, a parent's letter too | Each student |
| Showcase with name | Name on a showcased dish, shown to later batches; without it the dish is shown unnamed. The caption is staff's and must not identify the student (the screen says so) | Consent, read each time it is shown: withdrawing hides it at once | Each student |
| Selfie at attendance | A face photo, 7 days | Consent | Each student, if the college turns it on |
| Profile photo (Kishan, 9 Dec 2026) | A photo of the person as their picture, beside their name for the principal and the professors who teach them; one square, no metadata. The college may offer avatars (food emoji) instead or as well | Consent, read each time it is shown: withdrawing takes it off every screen at once and deletes it that night | Each person, if the college allows photos |
| Location check at attendance | Inside, outside or unknown | Consent | Each student, if the college turns it on |
| Staff administration | Staff identity and contact | Employment | College |
| Profiles (Kishan, 9 Dec 2026) | Gender, phone, a parent's or guardian's name, relation and phone (students), blood group. Each required, optional or hidden by the college; seen by the person, the principal and the professors who teach the student | Education, for safety in the kitchen and reaching a family; employment for staff. To confirm: questions 14 and 15 | College |
| Notifications on a phone (Phase 9) | The browser's push address and keys, while signed in; the announcement's title in each push | Education (the college's own notices), asked for by the person through the browser's prompt; off at any time. To confirm: question 10 | Each person, on their own phone |

The principal can export the college's list (name, email, URN, programme, batch, role, status) to an Excel file for the college's own records, for example to add next year's students at its end and import it. It needs a passkey or code check from the last 10 minutes, is audited (with the count, not the names), and never holds dates of birth. The file is made on the principal's device and is the college's to keep safe (section 1); Praxis keeps no copy.

The field-by-field inventory with class, retention and basis is in `docs/DATA_MODEL.md` section 8.

## 4. Consent ledger

- `consent_entries` is append-only, and keeps changes only: a switch set to what the person's own newest entry already says adds nothing (audit A88). Only each purpose's newest entry from the person and from a parent is read to decide it. For an adult, a purpose is on when their own newest entry gives consent. For a minor, while the college asks for a parent's letter (`privacy.minor_parent_letter`, off by default, ADR-0029; otherwise a minor is treated as an adult here), it is on only when the newest parent entry gives consent and the student has not switched it off themselves: a later parent letter never overrides the student's own choice to say no.
- Attendance (Phase 8): `selfie_attendance` and `location_check` apply only when the college switches the option on. Without consent the student is marked without a selfie, or with an unknown location, and flagged (J6.7, J6.8). The phone sends its position once per scan; only inside, outside or unknown is kept.
- Purpose keys: `privacy_notice` (acknowledged), `social_sharing`, `showcase_name`, `selfie_attendance`, `location_check`, `profile_photo`, and `core_use_minor` (used only if the tenant requires a parent letter for core use).
- Each entry records who gave it (self or parent), how (in app or paper letter), which notice version was shown, and who recorded it.
- Every gated feature asks one function, `hasConsent(user, purpose)`. That function is called from `can()`.

## 5. Students under 18

1. The principal enters the date of birth when creating a student. The server stores it only if the student is under 18, with the date they turn 18.
2. Core teaching use runs for minors under the educational-institution exemption. If the lawyer says a parent letter is also needed, the principal switches on one tenant setting and core use is locked until the letter is recorded.
3. Optional purposes are locked for a minor. The screen explains why.
4. The college collects a signed parent letter on paper (`docs/legal/parental-consent-letter.md`). The principal records it: date on the letter, a tick that it was matched to the admission record, and the purposes ticked. (A scan of the letter, stored in S3 Mumbai, was planned and is not built: the paper stays with the college.)
5. The matching features unlock at once. The parent can withdraw through the college; the principal records the withdrawal.
6. On the 18th birthday a nightly job clears the date of birth and asks the student to confirm each optional purpose personally. Built so far: parent consent stops counting at once on the 18th birthday, so each optional purpose is off until the student switches it on. A profile photo is the exception in practice: its upload is the student's own act and records their own consent with it, so a photo added before 18 stands on both and stays on. The proposed 30-day grace (keep the parent's consent until the student confirms) waits for the lawyer's answer to question 4.

No face matching is done anywhere. Selfies are looked at only by the class's professors and the principal, each view is audited and never cached, and they are deleted after 7 days. Withdrawing selfie consent (the student, or a parent's letter) hides them at once and makes them due for deletion.

## 6. Rights requests

- Anyone can raise a request from their privacy screen: access, correction, erasure or grievance. The principal can raise one on a person's behalf, for example for a parent. (Built in Phase 13.)
- Each request has a status, a due date 90 days out, a handler and a resolution. The principal is told in their inbox when one is raised, and warned at 60 and at 80 days; the person is told when it moves, and reads the answer on their privacy screen. Neither the inbox entries nor the audit log hold the person's name or what they wrote.
- A request is kept a year after it is answered, as the record that it was, also if the person is erased in the meantime; then the nightly job deletes it.
- **Access** produces a data-export bundle, a zip in S3 Mumbai: `data.json` with what Praxis keeps about the person (their profile, roles, batches and permission grants; their records with ingredients, earlier text kept after a conflict or a return, showcase picks, and the signed-off review as the college shows it to students; attendance and the phone they bound for it, by its key's thumbprint; consent entries; shares; journal exports; ingredient requests; inbox; rights requests; where they signed in, without tokens; passkey names; that a browser takes their notifications; the emails sent to them; the functions they were put on and, for staff, the stores they keep, the functions they were in charge of or planned and the notes they wrote on them, never the customer's details (audit A100)) and their files (dish photos, journal PDFs, selfies still kept, parent-letter scans). Left out on purpose, and said so in the file: sign-in secrets (password, passkey keys, codes, session tokens, push addresses), the audit log of staff actions, reviews not yet signed off, marks the college does not show students (J7.3; see question 12), and anyone else's data. The principal has it made (with a passkey or code check from the last 10 minutes); the person downloads it for 7 days from the privacy screen, and the principal can too, again with a fresh check. Each download is audited. A bundle still being made after half an hour has lost its job: it may be asked for again, and the night marks it failed. (Built in Phase 13.)
- **Correction** is done by the principal for identity fields. The audit log keeps the change.
- **Erasure** follows section 7: the principal deletes the account from the people screen, which starts the 15 days of grace.
- **Grievance** goes to the college's named contact, and to KodSpot's contact when it is about the service. Until question 8 below is answered, the principal is the college's contact in the app.

## 7. Retention and erasure

The retention engine is a nightly job. Every rule below is a tenant setting with the default shown.

| Data | Kept | Then |
|---|---|---|
| Student records, photos, assessments, attendance | Until course end + 1 year (`retention.after_course_days`, 365): from the latest course end of the student's batches | Erased after two warnings, by inbox and email: 30 days before, and again 48 hours before. The erasure comes no sooner than 30 days after the first warning and 48 hours after the second, however late the first came (a mistyped course end never erases anyone at short notice), through the same erasure as an account deletion. Not while the student's own request for their data is unanswered, or its bundle is being made or still to be downloaded: the warning tells them to ask, and the erasure waits. It waits, too, until each warning's email was sent: the 48 hours' warning only once the 30 days' one went, the erasure only 48 hours after the second one went (to within an hour). When one could not be sent (it failed after its retries, or was still waiting three days on), the student is warned again from the start and the erasure comes 30 days after that new warning, and the principal is told how many (a count, never names; audit A87). So an address that never takes an email (a mistyped or closed one) keeps its student warned again every 30 days and not erased, the principal told each time; whether to stop after one such round and erase with the inbox warning alone is open for Kishan. A course end moved later starts the warnings over. Staff, and students in no batch, are not erased this way. (Built in Phase 13.) |
| Selfies | 7 days, or at once when consent is withdrawn | File and row deleted |
| Profile photos | Until the person removes or replaces it (at once), its consent stops holding (that night: a withdrawal by the student or a parent's letter, a corrected date of birth; the student's own consent is recorded with their upload, so an 18th birthday alone does not end it) or the person is erased. It stops showing the moment its consent stops holding | File and row deleted; the night retries a file the store could not remove |
| Access-request bundles | 7 days | File deleted by the nightly job; the request says it expired, and a new one can be made |
| PDF export files, share images | 30 days | File deleted; can be made again. From Phase 7 an export past 30 days is refused for download at once; the retention engine (Phase 12) deletes the file |
| AI cache, offline command ids | 30 days | Deleted |
| Email delivery rows | 90 days | Deleted |
| Catalogue import runs (who started them) | 1 year | Deleted (the nightly job, from Phase 13) |
| Ingredient requests (who asked, who decided, the note) | 1 year after the decision; an open request no record uses, 1 year after it was made | Deleted; the lines that used it keep their text |
| Auth sessions | Expiry + 30 days | Deleted |
| That a person was put on a function, their duty and what was confirmed of their work (Phase 23b) | With the person | Erased with them, after the grace period; held in the locked archive with their other academic data; in their access bundle, without the customer. A planner's note on a function naming them by full name or URN reads "Erased with the person." from then on (audit A48); a note naming them otherwise (a nickname, a first name alone, or a name of one word or a URN of under four digits, which are ordinary words and quantities too) is not found. Nor is a name typed in a function's own text (its note, VIPs, arrangements) or in the copy of that text an issued prospectus holds: those are the college's paper about its customer, kept with the function, so anyone correcting an open function should take such a name out by hand. An issued prospectus keeps the names of the staff on it as they were (in charge, permitted by, issued by; audit A65); a staff member's name in it reads "Erased person" once they are erased. A register or report printed before then still names them: a paper outside Praxis is the college's to keep or destroy |
| A function's booking party: name, billing address, mobile (Phase 23a) | With the function. Offered again to those who plan when the same customer books (Phase 25): read from the function, no second copy, so it ends when the function’s own is removed. No period is set yet: the college confirms it (section 11, question 17) | Nothing is removed until then. Kishan's suggestion: the mobile and address a year after the function, the register line kept |
| Logs | 400 days | Deleted |
| Backups | 35 days | Deleted; erased data leaves the backups within 35 days |
| Date of birth | Until the 18th birthday | Cleared |
| Rights requests | A year after the answer; one never answered for a person since erased, 90 days and a year after it was raised | Deleted |
| Mail sent to `support@` or `privacy@kodspot.app` (forwarded to KodSpot's mailbox) | Like rights requests: a year after the matter is closed | Deleted from the mailbox by the operator |

**What "erased" means.** The person's identity fields are wiped and the account becomes an empty tombstone with status `erased`. Their records, lines, photos, assessments, attendance, consent entries, devices, push subscriptions and profile (gender, phone, a guardian's contact, blood group) are deleted. The profile is deleted at once even with the hold (`erasure.statutory_hold_days`), not kept in the locked archive: nothing a hold is for needs it. What the hold keeps, and what goes on the first night, is listed below. Audit rows stay but point at the tombstone, which holds no personal data. Showcase picks built on their records are removed. What the stores counted from their sheets stays in the register, by practical, dish and team number, never by person; a team counted with one of their sheets keeps that usage as recorded (audit A17). Their rights requests stay, as the record that they asked and were answered (the kind, the dates, the status), with what was written in them and in the answer replaced by "Erased with the person.", until their time in the table above.

**Account deletion.** A delete starts a 15-day grace period with undo. After it, the person cannot sign in and nothing about them appears anywhere in the app, apart from the bare record of their rights requests above, shown to the principal under "Erased person".

**One year after a deletion (Kishan, 10 Dec 2026): Rule 8(3).** The rule says a fiduciary must keep personal data, traffic data and processing logs for at least one year from the date of processing. The kickoff asks for real erasure after the 15-day grace. These can conflict when someone is deleted within a year of their last activity. The engine therefore has one setting, `erasure.statutory_hold_days` (built in Phase 12, ADR-0021):

- `365`, the value in use: on the night the grace ends, a copy moves to a locked archive that no app screen or role can read, and is physically erased 365 days after that night. **Held:** name, email, URN, date of birth, lab records with their ingredient lines, assessments, attendance, consent entries and dish photos (and parent-letter scans, should the app ever take them: today it has no way to add one). **Gone on the first night, hold or not:** among others, passwords, passkeys and second factors, sign-in sessions, devices, earlier versions of texts, shares, showcase picks, the inbox, email rows, batch places, roles, selfies, journal files and the profile.
- `0` (the kickoff as written): physical erasure right after the grace period.

Kishan chose 365 for this college on 10 Dec 2026. Both are tested, and another college could be given another value. The deletion notice and the warnings before an erasure say that the locked copy stays, and for how long.

**The same hold applies at course end.** A student's records leave the app a year after the course ends, through the same erasure, so the locked copy goes about two years after it. Kishan chose to keep it there too (10 Dec 2026): for lab records last changed before the course ended the rule's year has already passed by then, but a consent, mark or record changed during that last year would otherwise be kept for less than a year. Sign-in sessions go on the first night either way (question 16).

## 8. Where data lives

| Data | Where | Country |
|---|---|---|
| Database and job queue | Disk on the VM | India (Mumbai) |
| Dish photos, share images, college logos, PDFs, selfies, parent-letter scans, data exports, backups, log archives | S3 `ap-south-1` | India (Mumbai) |
| Logs, error reports | The VM | India (Mumbai) |
| Email | Amazon SES Mumbai | India |
| Mail people send to `support@` or `privacy@kodspot.app` | Forwarded by Cloudflare to KodSpot's own mailbox, at Hostinger | Outside India (the EU) |
| Web traffic | Cloudflare's network | Passes through Cloudflare; TLS ends there |
| "Improve my method" text | Anthropic | Outside India. Method text only. Emails, phone numbers, the student's name and URN and the college's names are swapped for placeholders before it is sent and put back in the answer on our server (ADR-0007 amendment). |
| Push messages | Google, Apple, Mozilla and Microsoft push services | Outside India. Encrypted title and link only. |
| Password breach check | Have I Been Pwned | Outside India. First 5 characters of a hash only. |
| Code and test runs | GitHub | Outside India. Synthetic data only. |
| A student's offline copies and waiting work | The student's own phone (IndexedDB, per college host) | Wherever the phone is |

**On the phone (J5.6, J5.7).** To work without network the app keeps, on the phone: the last copy of what the student opened (their records, the day's sessions, the catalogue), changes and photos not sent yet, and changes the server turned down, kept for the student to read. Rules:

- One person at a time. The app remembers whose work the phone holds. When someone else signs in on it, everything is deleted first.
- Sign-out sends what waits. If anything is still on the phone, the person is told it will be deleted and decides; it is deleted only after the server has ended the session.
- A session that ends on its own (expiry, signed out elsewhere) deletes the copies at once. Waiting work stays, so the same person signing in again loses nothing; anyone else signing in deletes it.
- Nothing on the phone is sent anywhere but the college's own Praxis host.

## 9. Sub-processors to list in the notice

| Company | Used for |
|---|---|
| Amazon Web Services | Server, disk, file storage and email in Mumbai |
| Cloudflare | Network security, bot check, dev login, and forwarding of mail sent to `support@`, `privacy@` and `dmarc@kodspot.app` (ADR-0023). Stores no files. |
| Anthropic | Rewriting method text on request |
| Google, Apple, Mozilla, Microsoft | Delivering push notifications to browsers |
| Hostinger | KodSpot's mailbox, where mail sent to `support@` and `privacy@` arrives (in the EU) |
| Brevo | Email, only if switched on as a fallback during an SES outage |

## 10. What we never do

- No third-party ad trackers or analytics scripts.
- No personal data to the AI provider.
- No real personal data in dev, tests, seeds, logs or screenshots.
- No face matching or other biometric processing.
- No storage of location coordinates. A photo's GPS position is dropped on the phone, or, from an old phone that sends its original, by the server, which deletes that original as soon as it has compressed it; an original whose phone never asks for it to be compressed (it went offline for good) is removed by the bucket's `incoming/` rule within 2 days.

## 11. Questions for the lawyer

The college's principal told Kishan that the college looks after the legal side: the five documents in `docs/legal/`, their review and their signing (10 Dec 2026). The drafts and these questions are there for whoever the college asks. Until the college confirms them, the drafts keep their DRAFT line.

1. Does the educational-institution exemption cover all core use for minors, or is the parent letter needed for core use too? And is a parent's letter needed for a minor's optional features? Praxis asks for none by default (Kishan, 15 Dec 2026, ADR-0029); the principal turns on "Ask for a parent's letter before optional features" in Settings if the college's adviser says so.
2. Decided by Kishan, 10 Dec 2026: a year (`erasure.statutory_hold_days` = 365, section 7). Rule 8(3) asks for at least that, if it applies here.
3. Is a signed paper letter, matched by the college to its admission record, "verifiable consent" under Rule 10?
4. When a minor with parental consent turns 18, must they consent again personally? Today the parent's consent stops counting on the birthday itself, so optional features switch off until the student consents. Is that right, or is a 30-day grace acceptable?
5. For adult students, is the basis consent taken at admission or voluntary provision for a specified purpose?
6. How long may consent proof and audit entries be kept after erasure?
7. Who reports to the Board and to CERT-In: the college, KodSpot, or both?
8. Who is named as the grievance contact for the college and for KodSpot?
9. Are the five drafts in `docs/legal/` fit to sign and publish?
10. Push notifications carry only the college's announcement titles, to a browser the person turned them on for, and the full text is in the inbox either way. Is the education basis right, with the browser's own prompt as the opt-in, or should push be a consent purpose with a parent's letter for students under 18?
11. The parent's letter agrees to a picture of the dish with the college's name. A student under 18 shares without their own name on the picture. Should the letter offer the child's name on shared pictures as a tick box of its own (like the showcase name), or should it stay off for every minor?
12. A college may hide the rating or the marks from its students (J7.3, J7.4). The data bundle answering an access request follows the same setting, so a student does not learn hidden marks through it. Does the right of access (section 11 of the Act) require the marks anyway?
13. A professor's or the principal's own access request returns what Praxis keeps about them as a person (their profile, sign-ins, inbox and so on). It does not list what they did as staff: the reviews they signed (their name stays on each), the sessions they planned, the announcements they wrote. Should a staff member's bundle include those?
14. Blood group is health information. A college may make it required of students, for an emergency in the kitchen. Is education (safety) a sound basis, including for students under 18 under the educational exemption, or must it be consent?
15. A student gives a parent's or guardian's name and phone number: the personal data of someone who is not a user. Is the college's education basis enough, and must the privacy notice say so?
17. Functions (Phase 23): the college keeps the name, billing address and mobile number of a customer who books a function, someone who is not a user and is given no notice inside Praxis. What is the basis, must the customer be told on the paper prospectus, and how long may the college keep these after the function? Until the college answers, Praxis removes none of it.
16. The locked archive (section 7) holds the academic and consent data of an erased person, but not their sign-in sessions, devices, inbox or profile. Is that enough for Rule 8(3), which speaks of personal data, traffic data and processing logs? The server's logs are kept 400 days either way.
