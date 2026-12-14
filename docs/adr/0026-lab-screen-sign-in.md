# ADR-0026: A lab's own screen, signed in by a pairing code

Status: Accepted (Kishan, 15 Dec 2026: "Display-only lab login").

## Context

Attendance is taken by a rotating code (ADR-0012, SPEC D15). Kishan asked that it run by itself, without a professor holding a phone up, shown in the lab (13 Dec 2026). A printed poster can be photographed and forwarded, so the code must stay a screen that changes every 5 seconds. The first lab screen (Phase 15g) ran in a professor's or the principal's session: a shared lab computer would then keep a staff account signed in all day, with the whole staff app one click away, and its polling would keep the 12-hour idle timeout from ever running.

## Decision

- **A lab screen is a device, not a person.** The principal (`academic.manage`) registers a screen for a lab under Academic › Labs and gets a one-time pairing code: 8 letters and digits from an alphabet of 31 with no look-alikes, valid for 15 minutes, stored hashed (SHA-256). On the lab's device, `/lab-screen` asks for the code once; pairing is limited to 20 tries a college per 15 minutes.
- **Its token opens one thing.** Pairing sets a random 32-byte token in an HttpOnly, SameSite=Strict, host-only cookie (`__Host-praxis.lab` on https), kept for about 400 days; only its hash is stored (`lab_screens`). The token is read by two routes only, `POST /api/lab-screen/now` and the pairing route. It is not a session: every other route treats the device as signed out.
- **It shows the lab's current practical.** `now` picks today's published practical in the lab whose attendance time around its start covers now (so the next of two back to back opens on time), else one under way; it opens that practical's attendance by itself once a start, as a screen does (J6.10); and it returns the code the server made for this step and the counts only, never the window's secret or anyone's name. Between practicals it says when the next starts.
- **Who it acts as.** The window it opens is recorded as opened by the person who registered the screen, and the audit entry names the screen (`labScreenId`). Pairing and switching off are audited too.
- **Switching off.** The principal switches a screen off (lost, replaced): its token goes and the device asks for a code again.
- The per-practical lab screen (`/sessions/:id/screen`) stays for a professor's own phone, at an outside activity for instance.

## Alternatives

- **A staff session on the lab computer.** Rejected: the risk above.
- **A display-only person account (a "lab" role).** A person account brings a password, MFA rules and a seat in every people list for something that is a device; a pairing code is simpler and revocable.
- **A printed QR poster.** Rejected for attendance: a photograph of it can be forwarded to an absent student.

## Consequences

- A stolen paired device shows a lab's codes until switched off; it holds no personal data and opens nothing else.
- Codes need the device online; it hides a code more than 5 seconds old.
