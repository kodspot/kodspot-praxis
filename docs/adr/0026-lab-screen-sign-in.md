# ADR-0026: A lab's own screen, signed in by a pairing code

Status: Accepted (Kishan, 15 Dec 2026: "Display-only lab login").

## Context

Attendance is taken by a rotating code (ADR-0012, SPEC D15). Kishan asked that it run by itself, without a professor holding a phone up, shown in the lab (13 Dec 2026). A printed poster can be photographed and forwarded, so the code must stay a screen that changes every 5 seconds. The first lab screen (Phase 15g) ran in a professor's or the principal's session: a shared lab computer would then keep a staff account signed in all day, with the whole staff app one click away, and its polling would keep the 12-hour idle timeout from ever running.

## Decision

- **A lab screen is a device, not a person.** The principal (`academic.manage`) registers a screen for a lab under Academic › Labs and gets a one-time pairing code: 8 letters and digits from an alphabet of 31 with no look-alikes, valid for 15 minutes, stored hashed (SHA-256). On the lab's device, `/lab-screen` asks for the code once; pairing is limited to 20 tries per address per 15 minutes (a limit per college would let anyone use up a college's tries).
- **Its token opens one thing.** Pairing sets a random 32-byte token in an HttpOnly, SameSite=Strict, host-only cookie (on https only `__Host-praxis.lab` is read), kept for about 400 days; only its hash is stored (`lab_screens`). Every minute a new token is offered in the answer; it takes over only when the device sends it back, so a lost answer costs nothing (the old token keeps working, and an offer not taken up in 30 seconds is replaced by a fresh one). The token it replaced is accepted for 30 seconds more, for a request already on its way. Later, that previous token can come from the same device: a browser restarting after a power cut reloads its cookie file, which it writes only every 30 seconds or so. So while the current token is in use (within 90 seconds) the previous one is refused with "in use on another device", and nothing is switched off; once the current one has gone quiet, the previous one becomes the screen's token again (`lab_screen.fell_back`) and the dropped one is spent. Spent tokens (replaced twice, dropped, or offers replaced) are remembered, hashed (the last 50): one coming back means two devices held the cookie, and the screen is switched off with `lab_screen.cloned` audited. The token is read by two routes only, `POST /api/lab-screen/now` and the pairing route. It is not a session: every other route treats the device as signed out.
- **It shows the lab's current practical.** `now` picks today's published practical in the lab whose attendance time around its start covers now (so the next of two back to back opens on time), else one under way; it opens that practical's attendance by itself once a start, as a screen does (J6.10); and it returns the code the server made for this step and the counts only, never the window's secret or anyone's name. Between practicals it says when the next starts.
- **Who it acts as.** No person: the window it opens has `opened_by` empty and `lab_screen_id` set, and the audit entry's actor is the system, naming the screen (`labScreenId`). Pairing and switching off are audited too. A screen of an archived lab is refused.
- **Switching off.** The principal switches a screen off (lost, replaced): its token goes and the device asks for a code again.
- The per-practical lab screen (`/sessions/:id/screen`) stays for a professor's own phone, at an outside activity for instance.

## Alternatives

- **A staff session on the lab computer.** Rejected: the risk above.
- **A display-only person account (a "lab" role).** A person account brings a password, MFA rules and a seat in every people list for something that is a device; a pairing code is simpler and revocable.
- **A printed QR poster.** Rejected for attendance: a photograph of it can be forwarded to an absent student.

## Consequences

- A stolen paired device shows a lab's codes until switched off; it holds no personal data and opens nothing else. A copied cookie gets nothing while the real screen is in use. If the real screen is off for more than 90 seconds, the copy can take the screen over until the real one comes back; its token is then spent, and the screen switches itself off with `lab_screen.cloned` audited. A copy is therefore caught, but only once the real device returns.
- Codes need the device online; it hides a code more than 5 seconds old.
