# Incident runbook

What to do when something goes wrong with security, privacy or availability. Read section 2 first in an emergency. The legal clocks in section 4 start when you become aware. Last updated 3 Dec 2026.

## 1. Severity

| Level | Means | Examples | Respond |
|---|---|---|---|
| S1 | Personal data exposed, changed or lost; or an attacker inside | Cross-college data leak, stolen database, account takeover of the principal, ransomware | Now. Legal clocks run. |
| S2 | Service down or a control failed, with no known exposure | Site down in lab hours, backups failing, marks audit chain broken | Within 1 hour |
| S3 | Degraded or at risk | One feature failing, a high finding from a scan, disk above 80% | Same day |

When unsure between two levels, take the higher.

## 2. First hour

1. **Write down the time you became aware.** Every legal deadline counts from it.
2. **Open an incident note** in a private file: timeline, what you see, what you do. Add to it as you go.
3. **Contain.** Pick the matching action in section 3. Stopping the harm comes before finding the cause.
4. **Preserve evidence** before changing things: take an EBS snapshot, copy the logs for the period, save the audit-log rows.
5. **Decide the severity.** For S1, tell the college's principal at once (section 5) and start the clocks in section 4.
6. Do not delete logs, do not restore over the evidence, and do not discuss details on public channels.

## 3. Containment actions

| Situation | Do |
|---|---|
| A user account is taken over | Block the account (ends every session). Reset its password. Remove unknown passkeys and devices. Read its audit trail. |
| A staff or principal account is taken over | The above, then review every permission grant, mark change and deletion it made. Undo with the audit log. |
| A secret has leaked | Rotate it now (`docs/RUNBOOK.md` section 8). Search logs for its use. Treat data it protected as exposed until shown otherwise. |
| A bug shows one college's or student's data to another | Turn off the affected module for all tenants. Deploy the fix through dev. List exactly which rows were readable and by whom. |
| The VM is compromised or encrypted | Snapshot it, then isolate it by removing its Tunnel. Build a new VM. Restore the database to a point before the intrusion. Rotate every secret. |
| The database is damaged | Stop the app. Restore to a point in time. Check row counts and the audit chain before reopening. |
| Backups are failing | Fix today. Take a manual full backup. Run a restore drill before trusting it. |
| The site is down | Check the external monitor, then `/readyz`, the Tunnel, memory and disk. Roll back the last deploy if it started then. |
| Email is suspended or bouncing | Pause invites. Check the SES configuration set. Switch to the fallback SMTP provider only with Kishan's decision. |
| The AI budget is burning | Turn off the `ai_writing` module. Check the ledger for the account responsible. |

## 4. Legal clocks

| Clock | Duty | Who acts |
|---|---|---|
| At once | Tell the college. It is the Data Fiduciary. | KodSpot |
| 6 hours | Report the cyber incident to CERT-In (Directions of April 2022). | KodSpot for its systems; lawyer to confirm the split |
| Without delay | Tell each affected person: what happened and when, likely consequences, what is being done, what they can do, and a contact for questions (DPDP Rule 7(1)). | College, with text from KodSpot |
| Without delay | Tell the Data Protection Board: nature, extent, timing, location and likely impact (Rule 7(2)(a)). | College |
| 72 hours | Give the Board the detailed report: updated facts, causes, mitigation, findings on who caused it, steps to prevent a repeat, and a report on the notices sent to people (Rule 7(2)(b)). The Board may allow longer on written request. | College, with facts from KodSpot |

DPDP breach duties apply from mid-May 2027. Follow them now anyway. CERT-In's contact details must be taken from cert-in.org.in at the time, not from memory.

## 5. Contacts

Fill these in before go-live. Keep a printed copy.

| Who | Name | Phone | Email |
|---|---|---|---|
| KodSpot owner | Kishan | TO FILL | TO FILL |
| College principal | TO FILL | TO FILL | TO FILL |
| College privacy contact | TO FILL | TO FILL | TO FILL |
| Lawyer | TO FILL | TO FILL | TO FILL |
| CERT-In | From cert-in.org.in | | |
| AWS, Cloudflare support | Through each console | | |

## 6. What to collect

- Timeline with times in IST and UTC.
- Which data, which people, how many, which colleges.
- How it happened, and how you know.
- What was done and when.
- Logs, audit rows, snapshots and screenshots, stored in S3 Mumbai under an incident prefix.
- Whether the data was encrypted or otherwise unreadable to whoever got it.

## 7. Message templates

**To the college (at once)**

> We became aware at [time, date] of an incident affecting [system]. What we know so far: [facts]. Data that may be affected: [types, number of people]. What we have done: [actions]. What we need from you: [decision or contact]. We will update you by [time]. Contact: [name, phone].

**To an affected person (college sends)**

> On [date] we found that [plain description]. This may have involved your [data types]. It could mean [likely consequence]. We have [steps taken]. You should [steps they can take, such as changing a password]. If you have questions, contact [name, phone, email].

**Status page or in-app banner**

> Some features are unavailable while we fix a problem. Your saved work is safe. We will update this notice by [time].

## 8. Afterwards

1. Within a week, write a review: timeline, cause, what worked, what did not, and actions with owners and dates.
2. Add a test that would have caught it. A bug fix starts with a failing test.
3. Update this runbook and `docs/SECURITY.md`.
4. Tell the college what changed.

## 9. Practice

- Once before go-live, and then every six months, walk through one S1 scenario on paper with the clock running.
- The monthly restore drill is the practice for data loss.
