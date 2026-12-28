# Incident runbook

What to do when something goes wrong with security, privacy or availability. Read section 2 first in an emergency. The legal clocks in section 4 start when you become aware. Last updated 6 Dec 2026, after the first walk-through (`docs/qa/phase-13.md`, 13q).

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
| A user account is taken over | The principal blocks it on its People page at once: every session ends and sign-in is refused. Then the operator runs `sudo /opt/praxis/src/infra/admin.sh prod account:lock --host <college host> --email <address> --reason "…"`. In one transaction, inside that college only (the app role under row-level security), it keeps the account blocked, ends its sessions, removes its passkeys and authenticator, ends reset and invite links, replaces the password with a one-time password (printed once, for the person) and writes the audit entry. Read the account's trail on the Audit screen, filtered to that person. Release its attendance phone if that was used. When it is safe, the principal unblocks it (or the operator runs `account:reopen`); the person signs in with the one-time password and sets a new password and MFA. Never unblock before `account:lock`: the phished password would work again. |
| A staff or principal account is taken over | The above, then review every permission grant, mark change and deletion it made on the Audit screen. Grants: revoke on the person's page. Marks after sign-off: the reviewer amends them back with a reason, so the history shows both. A deletion still in its 15 days: undo it. If the principal's own account is the one taken over, no one in the college can block it: the operator runs `account:lock` at once, and `account:reopen` when it is safe. |
| A secret has leaked | Rotate it now (`docs/RUNBOOK.md` section 8). Search logs for its use. Treat data it protected as exposed until shown otherwise. |
| A bug shows one college's or student's data to another | There is no per-module switch. Roll prod back to the previous image if the bug came with the last release; otherwise put Cloudflare Access in front of prod until the fix is out. Deploy the fix through dev. List exactly which rows were readable and by whom, from the request logs (they carry the person's and college's ids). |
| The VM is compromised or encrypted | Snapshot it, then isolate it by removing its Tunnel. Build a new VM. Restore the database to a point before the intrusion. Rotate every secret. |
| The database is damaged | Stop the app. Restore to a point in time. Check row counts and the audit chain before reopening. |
| Backups are failing | Fix today. Take a manual full backup. Run a restore drill before trusting it. |
| The site is down | Check the external monitor, then `/readyz`, the Tunnel, memory and disk. Roll back the last deploy if it started then. |
| Email is suspended or bouncing | Pause invites. Check the SES configuration set. Switch to the fallback SMTP provider only with Kishan's decision. |
| The AI budget is burning | The monthly stop (`ai.monthly_stop_paise`) halts it on its own. To stop at once for one college, the operator sets `ai.enabled` to false in its `tenant_settings`; for every college, remove the provider key from the env file and restart the app. Check `ai_usage` for the account responsible. |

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

Fill these in before go-live, on a printed or private copy only. Never commit names, phone numbers or emails here: the repository is public.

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
- Walk-throughs so far: 6 Dec 2026, a professor's account taken over (`docs/qa/phase-13.md`, 13q).
