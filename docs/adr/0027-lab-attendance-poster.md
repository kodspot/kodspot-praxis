# ADR-0027: A lab's printed attendance poster

Status: Accepted (Kishan, 14 Dec 2026: "each physical laboratory should have its own permanent printed attendance QR code").

## Context

Attendance was taken by a code that changes every 5 seconds (ADR-0012), shown on the professor's phone or on a lab's own paired screen (ADR-0026). Trying it for the demonstration, Kishan found the pairing and the daily setup too much: he wants a poster printed once per lab, with no tablet, TV or spare phone in the lab and nothing for the professor to open.

## Decision

- **One code per lab, printed.** The principal (`academic.manage`) prints a lab's poster from Academic › Labs: an A4 PDF (Typst, `packages/render-templates/poster`) with the college, the lab, a large QR code drawn as vector squares (good in black and white) and three steps. The QR code holds `https://<college host>/scan/<code>`, where the code is 22 random characters kept on the lab (`labs.poster_code`, not hashed: it is printed for anyone to see). Every download is the same poster; **Replace poster** (with a fresh passkey or code check) makes a new code and the old poster stops working at once.
- **The server finds the practical.** A scan of the poster (`POST /api/attendance/scan`, the same route as the rotating code) names the lab. The practical is the student's own, in that lab, today, published and not cancelled, from 15 minutes before its start until its end; of two that follow each other, the one whose start is nearest. Present until 15 minutes after the start, late after that. Refused with a plain reason: the poster replaced, another class's practical, too early (with the time it opens), closed by the professor's hand, or none now. A second scan changes nothing. No attendance window is needed: the entry has no `window_id` and `method = 'poster'`.
- **A fresh signature each time.** A poster's code never changes, so the phone signs a moment the server gives this student (`GET /api/attendance/challenge`, an HMAC of the college, the student and the time) and the scan must arrive within 2 minutes of it: a signed scan cannot be kept and replayed for later practicals, by the student or by anyone signed in as them on another device.
- **Everything else as before.** The scan is signed by the student's one registered phone (J6.4); the college's fingerprint-or-face, location and selfie options apply and flag what is missing; the professor's roster, counts and corrections are unchanged.
- **Two ways to scan.** The app's own Scan reads the poster on every phone. A phone's camera opens the address: on Android in the app; on an iPhone in Safari, where the student signs in once (a home-screen app keeps its own sign-in). The address is also printed under the steps for a camera that fails.
- **The rotating code stays,** on the professor's phone or a paired lab screen, for a professor who wants it.

## Alternatives

- **The rotating code only.** Rejected for the normal case: it needs a screen in the lab, which the college does not want to provide.
- **A poster per practical.** Rejected: printing every day is the work the poster is meant to remove.
- **A poster that names a practical, not a lab.** Rejected: it would need reprinting whenever the timetable changes.

## Consequences

- A photograph of the poster works from anywhere: the code does not prove presence (accepted by Kishan, 14 Dec 2026). The safeguards are the one registered phone per student, the professor in the room with the live count, and, if a college wants it, the existing "inside the college" location check (off by default), which is a hint only: the phone reports its own position, so a script can report the college's and a photographed poster then passes with no flag (audit A90, 25 Dec 2026).
- Replacing a poster is how a misused one is stopped; it is audited (`lab.poster_replaced`).
