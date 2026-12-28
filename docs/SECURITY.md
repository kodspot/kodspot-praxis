# Security

The security rules for KodSpot Praxis and how each is proved. Target: OWASP ASVS 5.0, Level 2. Last updated 6 Dec 2026.

## 1. ASVS 5.0 chapter map

This table maps at chapter level, with the chapter names of the official ASVS 5.0.0 file. The requirement-by-requirement Level 2 checklist is `docs/qa/asvs-l2.md`, generated from that file by `scripts/asvs.ts`. On 6 Dec 2026, after every open item was checked against the code: 133 met, 34 partly met, 11 planned, 75 not applicable, of 253 (13n). What is left, and the slice or decision each waits for, is in `docs/qa/phase-13.md` (13i).

| Chapter | How we meet it |
|---|---|
| V1 Encoding and Sanitization | React escapes output. Student text is rendered as text, never as HTML. Typst and SQL inputs are passed as data, never built from strings. |
| V2 Validation and Business Logic | Zod at every boundary. Status changes go through one transition function. Idempotency keys on writes. |
| V3 Web Frontend Security | CSP, security headers, no third-party scripts except Turnstile, host-only cookies. |
| V4 API and Web Service | One Zod contract per route for its parameters, query, body and answer (`apps/api/src/routes.ts`), same-origin only, no CORS. No OpenAPI file is generated yet; the ZAP API scan will need one (Phase 0B). |
| V5 File Handling | Section 6. |
| V6 Authentication | Section 2. |
| V7 Session Management | Section 3. |
| V8 Authorization | Sections 4 and 5. |
| V9 Self-contained Tokens | Not used for sessions. Attendance codes are short-lived HMACs (ADR-0008). |
| V10 OAuth and OIDC | Not used in the app. GitHub OIDC is used only by the deploy pipeline. |
| V11 Cryptography | Section 11 lists every key and algorithm. No home-made primitives. |
| V12 Secure Communication | TLS at Cloudflare, encrypted Tunnel to the VM, no open inbound port. |
| V13 Configuration | Env schema validated at start-up. Secrets outside the repo. Dev and prod fully separate. |
| V14 Data Protection | PII inventory with retention, private buckets, encrypted backups, no personal data in logs. |
| V15 Secure Coding and Architecture | Pinned dependencies, CI scans, route registry, reviewer agent. |
| V16 Security Logging and Error Handling | JSON request logs with request ids, an append-only hash-chained audit log; who and where on every line; alerts by email from the VM's health check and the backup heartbeat (section 6). |
| V17 WebRTC | Not used. |

## 2. Authentication

- Accounts are created only by the principal or super-admin. There is no public sign-up route.
- Email and password. Passwords are 12 to 128 characters with no composition rules. Hashing is Argon2id (19 MiB memory, 2 iterations, 1 lane).
- New and changed passwords are checked against known breaches through the Have I Been Pwned range API. Only the first 5 characters of a hash leave the server.
- First sign-in forces a new password, and it must differ from the one-time password. A one-time password left unchanged for 7 days stops signing in ("ask your college for a new one"), as an invite link does. (Phase 13, ASVS V6.4.1.)
- MFA is mandatory for principal, professors and super-admin: TOTP with backup codes, or a passkey with fingerprint or face. Enrolment is forced before any other screen.
- Backup codes (shown once when the authenticator app is set up) work at sign-in and at the check, each once.
- A lost second step is reset by the principal (`POST /api/people/:id/second-step/reset`, `people.manage` with the fresh check), never their own and never another principal's. It ends the person's passkeys, authenticator, backup codes and sessions, emails them, and is audited (`person.second_step_reset`). Until they enrol again the account stands on its password alone, as at a first sign-in, so the page says to do it only when sure who is asking.
- An authenticator code is taken once. The library accepts the code for this 30-second step and one either side and remembers none, so a code seen over a shoulder worked again for up to 90 seconds: each code that passes is now kept as a hash (with the person's id) for that time, and the same code again is refused, at sign-in or inside a session; of two sent at once, one gets in. (Phase 13, ASVS V6.5.1.)
- The security screen lists a person's passkeys. Removing one needs the 10-minute check. For an account without the authenticator app, a password sign-in in the last 10 minutes by a session that has passed no check is also enough, so a student can remove a passkey someone else added; staff always pass the check first.
- Every forced step (new password, MFA set-up, the check) offers Sign out.
- A password change starts a new session, which has passed no check: staff pass it again.
- Every staff session must check its passkey or code before anything else, even before a forced new password, including one opened before the factor was set up and a "trusted device" one. Setting up an authenticator app, or passing its code at sign-in, ends the person's sessions that never checked one. (Review finding, 4 Dec 2026.)
- While a forced step is pending (new password, MFA set-up, the check), the auth endpoints serve only what completes it, and sign-out.
- Only the auth endpoints the app uses are served (sign-in, sign-out, password change, reset by email, authenticator set-up and code, passkey set-up and sign-in). The library's others, such as update-user, list-sessions and account linking, answer 404, so nothing bypasses the route registry and the audit log.
- A passkey is offered to every user. User verification is always required. Passkeys are bound to the exact host name. On a phone, a new passkey is made with the phone's own screen lock (a platform authenticator), so the phone never offers only a security key over NFC; a laptop may still use a phone or a security key. (Kishan, 9 Dec 2026.)
- Once an account has a second factor, adding, removing or changing a factor (passkey or authenticator app) needs a passkey or code check from the last 10 minutes. A first passkey needs a password sign-in from the last 10 minutes, so a session left open (say on a lab computer) can never add one; that first registration then counts as the check. The same holds for turning on the authenticator app. Without this, a stolen password could add the attacker's own factor and walk past MFA. (Found and fixed 4 Dec 2026, proved by an integration test.)
- Sensitive staff actions need a passkey re-check within the last 10 minutes: a change to signed-off marks, permission changes, block or delete, bulk actions, data exports (the people list, a data bundle). The papers of a function (its prospectus, the register, the report of who did what, a person's record of functions) are not data exports in this sense: those who may read the same rows on screen print them without the check; each is rate-limited, made on request, never stored, and audited. Marks sign-off asks once per marking run: again after 10 minutes without a sign-off, and at least every 2 hours (ADR-0018). The passkey is the quick way: fingerprint, face or screen lock.
- Turnstile runs on sign-in and on asking for a reset link, checked in front of the auth library (`packages/auth/src/front-door.ts`), so a request without a token Cloudflare passed never reaches it nor counts against the campus's address (audit A28). The page shows the widget wherever the bootstrap carries a site key (dev and prod; none on the PC), and sends its single-use token with the request. (Found in Phase 13: until then the sign-in page sent no token, so sign-in would have failed on dev.)
- Password reset by email (J1.10). The answer is the same for a known and an unknown address, and the email is queued in the background after the answer, so the time taken does not tell either. Only an active account gets a link, at most 3 an hour. The token is stored only as its SHA-256, works once, for 1 hour, travels in the URL fragment (`/reset#<token>`), and is wiped from the address bar. A person's unused reset links end when their email changes, when the principal gives a one-time password, and on a block or a deletion, so an undo hands no one the account. (Review finding, 5 Dec 2026.) On its way to the mail worker it is sealed (AES-256-GCM under `DATA_ENCRYPTION_KEY`, bound to its email), so neither the database nor the job queue holds a usable token. A reset ends every session.
- A person is emailed when their password changes (by them, by a reset, or by the principal's one-time password) and when a passkey is added to their account, with what to do if it was not them. Each of these is audited (`password.changed`, `password.reset`, `password.one_time_set`, `passkey.added`).
- Sign-in failures get progressive delays, then a temporary lock. The response never says whether the account exists. Each attempt is counted before its password is checked, so parallel guesses cannot share one count.
- Authenticator codes typed inside a session are counted the same way: 5 wrong in a row lock codes for 15 minutes. (The library counts only codes typed at sign-in.)
- The library's own "fresh session" rule is off: it would stop students adding a passkey after the first day. The 10-minute check above guards factor changes instead.
- Auth is Better Auth 1.7.28, pinned and wrapped (ADR-0005). Every rule in this section has its own test.

## 2a. People and invites (Phase 1)

- Only the principal adds people. A new person gets an emailed single-use link or a one-time password shown once on the principal's screen; either way the first password is their own choice.
- The invite token is made by the worker, emailed, and stored only as its SHA-256. It works once, for 7 days, and a new invite ends the earlier links. It travels in the URL fragment (`/welcome#<token>`), so it never reaches a server log or a Referer, and the page wipes it from the address bar.
- Grants, the CSV import, the catalogue import (its check, a dry run, does not), a new one-time password, changing someone's email or date of birth, and putting a teacher on a batch (also when adding a professor with a batch) need a passkey or code check from the last 10 minutes.
- A link works only for someone who has never set a password; an active person gets a one-time password instead, so no link can reset an active account. Changing a person's email, or giving them a one-time password, ends their unused links; a one-time password also calls off invite emails still waiting to be sent. A link whose email failed to send is removed, so the earlier one keeps working.
- A professor sees only themselves, the students of the batches they teach, and those batches; the queries apply this, and each record is checked again with can() and a record-level rule.
- The API checks access before it reads any input, so a refusal never depends on the request's contents.
- Every change in this journey writes an audit entry with ids only: field names, never values.

## 3. Sessions

Sessions are server-side rows. The cookie is `__Host-` prefixed, HttpOnly, Secure, SameSite=Lax, and set for the host only, never for the parent domain.

| Role | Idle timeout | Absolute lifetime |
|---|---|---|
| Student | 7 days | 30 days |
| Principal, professor, Stores Manager, Chef | 12 hours | 7 days |
| Super-admin | 30 minutes | 12 hours |

- A person may be signed in on any number of devices at once; each is its own session, shown on the security screen with its device and last use. They can sign out of all other devices there at any time. The list comes from our own route and carries session ids only, never tokens or IP addresses.
- Blocking an account ends every session at once.
- A password change ends all other sessions.
- Every request checks that the session's tenant equals the host's tenant.
- A college answers only at its own host, spelled one way: lower case, and with no port behind the tunnel. Each other spelling would get its own auth instance.

- A person ends one chosen session of their own, or all the others, from the security screen. The principal signs a person out everywhere without blocking them (a phone lost, a session left open), after the fresh check, audited as `person.sessions_ended`. A passkey check made from inside a session ends the session it was made from. (Phase 13, 13m.)

## 4. Authorisation

- Deny by default. A route cannot be registered without a permission key or an explicit `public: true`.
- One check in every handler: `can(user, action, resource)`.
- Action names are typed constants in `packages/shared`. Roles, role-to-action mapping and per-user grants are data. The built-in roles of every college hold exactly `DEFAULT_ROLES` (`packages/shared/src/access.ts`): after each migration the sync adds what is missing and removes what the default no longer lists, so taking a permission away in code takes it away from every college (audit A82). No route changes a role. A unit test pins `DEFAULT_ROLES` and `GRANTABLE` to the table below (audit A81).
- Grants (`permissions.manage`, the principal, with the fresh check): only to a professor, and only the keys in `GRANTABLE`: `catalogue.edit`, `stores.read`, `stores.manage`, `functions.read` and `functions.manage`. An allow grant adds one; a deny grant takes away one the role gives (a professor's `catalogue.edit`, say). One active answer per person and permission, optionally until a date.
- Record-level rules: a student sees only their own records; a professor sees their batches; the principal sees everything in the tenant.
- A generated test (`apps/api/test/platform.int.test.ts`) calls every guarded route signed out and with another college's session and expects 401, and as each role of the same college (staff past their second factor) and expects 403 wherever the role lacks the route's permission (audit A83). Record-level rules (another student's record, a batch not taught) and checks inside handlers are tested in each module's own tests; a Stores Manager and a chef must set up a second factor like other staff, and the stores' managers ask again for a check older than 10 minutes.
- College name and logo (ADR-0030): `settings.manage`, each change after a fresh check and audited. The app role changes `tenants` only through `set_college_names()` (security definer: the name and short name of the college in context, nothing else). A logo is re-encoded by the server (no metadata, no SVG); the logo and the icons are served signed out, as the sign-in page needs them, and name nothing but the college.
- Courses (Phase 17b): `catalogue.courses`, the principal's alone by default; every add, rename, move, switch-off and removal needs a fresh passkey or code check and is audited, because every dish and menu hangs on them.
- Review (Phase 6): `records.review` (professors, for the batches they teach) and `settings.manage` (the principal). Taking a dish photo down needs `records.review` on the record's batch or `academic.manage` (the route is registered under `records.read`, which both hold, and the handler refuses anyone else with 403; audit A35). Signing a review off needs a check once per marking run (ADR-0018); changing it afterwards needs a check in the last 10 minutes and a reason. The queue's filter lists are capped at 500 each, and the screen says when one is.
- Attendance (Phase 8): `attendance.manage` (professors for their batches, the principal) and `attendance.scan` (students). A scan is accepted only with the current code (this step or the one before, by the server's clock), signed by the key set up in the student's browser, for a class the student is in, while the window is open. A passkey sign-in (fingerprint, face or screen lock) in the last 10 minutes, the location and the selfie are recorded as flags for the professor, never silent passes and never a refusal that blocks a student without a passkey. Coordinates are used once and never stored or logged; the request body is not logged.
- Block and delete (Phase 12): the principal (`people.manage`), never on their own account, and never on another principal's: blocking, deleting, unblocking, restoring, signing out, a one-time password, a second-step reset or a new email for another principal are refused (409 `principal`, skipped in bulk) and left to KodSpot support (`account:lock` and `account:reopen`), so a taken-over principal cannot lock out the other and a college always keeps one (audit A56). A block or a deletion deletes every session of the person at once; sign-in refuses both. A deletion gives 15 days of grace with an emailed notice and an undo, then the nightly job erases the person (ADR-0021). More than 5 at once needs a passkey or code check in the last 10 minutes and the typed phrase ("DELETE 6"); and from the sixth block or deletion by one person in 10 minutes, however they arrive (one at a time, in bulk, sent at the same moment: counted under a lock), the check too. The single routes allow 30 an hour. Each step is audited and in the status history. The app learns of a 401 on any call and shows the sign-in screen. The consent ledger and the locked archive are reached only through two narrow security-definer functions and a column grant.
- Showcase (Phase 11): `showcase.pick` (the principal for every batch, a professor for the batches they teach, as a resource rule), on reviewed records only, up to the college's limit per dish and batch under a per-dish lock. Viewing is `showcase.read` (students and the principal) with a resource rule: a pick of one of the viewer's own open batches is not shown, in the list or through the photo route. Its photos come through `/api/showcase/:pick/photos/:media`, which serves only a ready dish photo of a picked, still-reviewed record. The record itself, and `/api/media/:id`, stay closed to them. The name is read from consent on each request, and only for an active student. Picks, caption changes and removals (with what was removed) are audited.
- Sharing (Phase 10): `records.share` (students, their own records only). A card or a share needs the student's consent to sharing (for a student under 18, a parent's letter as well), a submitted record, a photo of that record, and by default a professor's review; the college is named only on reviewed work. The card is made by Typst in the API from a JSON file and the record's own photo: every value is shown as plain text, never markup, with a 20-second limit, at most two at a time and 20 waiting (more answer 503 "busy"); a request whose student has gone by its turn is skipped. The photo is read only when its turn comes. It is sent `private, no-store` and not kept. A student under 18 cannot put their name on it (403), whether or not the college asks for a parent's letter (ADR-0029 amendment, audit A78). The caption never reaches the server. The principal's setting change is audited.
- Rights requests (Phase 13): `rights.raise` (everyone: their own requests, 10 an hour per session and 10 a day per person, counted under a lock per person however often they sign in; the principal recording requests for others is not held to the daily count, audit A88) and `rights.manage` (the principal: every request, raising one for a person of the college, and the answer). The data bundle answering an access request is a data export: making it needs `rights.manage` and a passkey or code check from the last 10 minutes (10 an hour); downloading it, the person it is about, or the principal with a fresh check of their own (anyone else gets 404), private and not cached, each download audited; it lives 7 days. A bundle still being made after half an hour may be asked for again, and the night marks it failed. A person sees only their own. A closed request cannot be reopened. Each step is audited with ids and statuses only, and in the status history.
- Announcements (Phase 9): `announcements.publish` (the principal). Only the principal fetches an announcement; everyone else has their inbox copy and nothing more. A role or batch must be the college's own, and the audience is decided on the server. A push carries the title and the inbox link only, encrypted for that browser (RFC 8291) and signed with the server's VAPID key (one pair per environment); push services cannot read it. A subscription is accepted only at the browsers' own push services and with a key that is a P-256 point; the worker sends nowhere else and follows no redirect. It belongs to the sign-in it was made in and is deleted with it, so signing out, signing out elsewhere or a session running out (the app's limits per role, checked by the worker too) all end it; a phone that changes hands drops it rather than carry it over. A browser belongs to one person at a time; a person keeps their newest 5.
- Journal (Phase 7): `journal.export` (students). An export takes only the student's own submitted or reviewed records; the worker checks again that every record is theirs. The file is served only to its student, `private, no-store`; on S3 the API reads the file and this guarded route serves it, with no presigned address (ADR-0017 amendment, 7 Dec 2026). Typst runs on a copy in a temporary folder with a one-minute limit, and every value reaches it as data, never as markup. A student's own answers leave out the rating and marks when the college hides them: absent, not empty.

Default permissions by role:

| Area | Principal | Professor | Student | Stores Manager (Phase 21) |
|---|---|---|---|---|
| People: add, block, delete, import | Yes | No | No | No |
| Grant and revoke permissions | Yes | No | No | No |
| Dashboard (`reports.read`): counts, rates and trends across the college, and the names of students whose attendance is low | Yes | No | No | No |
| Catalogue: read | Yes | Yes | Yes | Yes |
| Catalogue: edit (ingredients, dishes, college rates, the Excel import), resolve ingredient requests | Yes | Yes, by default (Kishan, 14 Dec 2026); the principal can take it from one professor with a deny grant | No | No |
| Ingredient request: create | No | No | Yes | No |
| Sessions: create and manage | All batches | Own batches | No | No |
| Records: write | No | No | Own | No |
| Records: read | All | Own batches | Own | No |
| Attendance: open, close, correct | All batches | Own batches | No | No |
| Attendance: scan | No | No | Self | No |
| Review: rating, marks, feedback, sign-off | Read only | Own batches | No | No |
| PDF export, share | No | No | Own | No |
| Announcements: publish | Yes | No | No | No |
| Showcase: pick | Yes | Own batches | No | No |
| Modules, settings, audit view, parent letters | Yes | No | No | No |
| Rights request: raise | Yes | Yes | Yes | Yes |
| Stores (Phase 21): read | All | Only with the principal's grant | No | All active stores |
| Stores: keep (receive, count, correct) | All | Only with the principal's grant, the stores given | No | The stores the principal gives them |
| Stores: set up (on or off, stores, managers, which lab uses which) | Yes | No | No | No |
| Functions (Phase 23a): plan (make, change, send, cancel, copy) | Yes | Only with the principal's grant | No | No |
| Functions: permit, refuse, withdraw | Yes | No | No | No |
| Functions: turn on or off, the number prefix | Yes | No | No | No |

A Chef (Phase 23) is a fifth staff role: it reads the Catalogue and holds `functions.read`, and nothing else in this table. `functions.read` is also every professor's and student's from Phase 23b: by itself it shows only the functions a person is put on, and of those only the team's part (below).

## 5. Tenant isolation

- Every tenant table has `tenant_id`, forced row-level security and a tenant policy. The app's database role cannot bypass it. The API, the worker and the admin commands check this at start and refuse to run on a role that is a superuser or has BYPASSRLS (audit A79).
- All queries go through the tenant-aware pool, which sets the tenant on every connection checkout. Nothing else may open a connection.
- Composite foreign keys stop a row from pointing at another tenant's row.
- A catalog test fails the build if any table is missing these.
- Object storage uses per-tenant prefixes, and every signed URL is issued only after `can()` passes.
- Each tenant is its own origin, so cookies, storage and passkeys are separate by browser design.

## 6. Baseline controls

**Transport and edge**
- TLS ends at Cloudflare. The VM is reached only through the Tunnel. The security group has zero inbound rules.
- Free Cloudflare WAF rules and one rate-limit rule on the auth paths. Dev sits behind Cloudflare Access.

**Headers**
- `Content-Security-Policy`: `default-src 'self'`; scripts from self and Turnstile only, with `'wasm-unsafe-eval'` for the grammar checker; images from self, `blob:` and `data:`; `connect-src` self and Turnstile (files come through the API's own routes, so no storage host is listed); `frame-ancestors 'none'`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`.
- HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`.
- `Permissions-Policy`: camera and geolocation for self only; everything else off.

**Requests**
- CSRF: SameSite cookies, an `Origin` check on every state-changing request, and JSON-only bodies. The one exception is `POST /email-events`, SES's bounce and complaint reports through SNS (ADR-0011): it belongs to no college, so no session exists for a forged request to ride on. It trusts a message only when SNS signed it and it comes from the exact topic in `SES_EVENTS_TOPIC_ARN`; without that setting the route answers 404. The certificate is fetched only from SNS's own host in the topic's region (`sns.<region>.amazonaws.com`, https, default port) at SNS's certificate path with no query, and kept only once it has proved a signature (a few at most); a subscription is confirmed only by a `ConfirmSubscription` link on that same host. Any future route without a college skips the `Origin` check too, so it must prove its caller itself. It reads the event's type, the bounce type and the two tags the worker put on the message (the college and the email's id); the recipient's address in the report is never stored or logged. A permanent bounce or a complaint marks only that email, only if it was sent, inside that college's tenant context. (9 Dec 2026.)
- CORS: none. The API and web app share one origin.
- Every params, query, body and job payload is validated with Zod.

**Rate limits (starting values, tuned in hardening)**

A whole class shares the college's one public IP, so per-IP limits stay high and the per-account limits do the protecting. (Changed 4 Dec 2026: the first draft had 20 sign-ins per 15 minutes per IP, which would lock out a class signing in together.) Every window starts at its first request and ends on time, whatever comes in between: the auth library's own store starts it again at each request it allows, so a college in steady use never cleared its count and would have been locked out for 15 minutes at every 200th sign-in (fixed 10 Dec 2026, `packages/auth/src/rate-window.ts`).

| What | Limit |
|---|---|
| Sign-in | Per email, whether or not the account exists: delays of 1, 2, 4 and 8 s from the 3rd failure; paused until the window ends after 5 failures in 15 minutes; 15-minute lock after 10 failures without a success. A device that signed in to the account with its current password carries an HttpOnly, host-only cookie (`__Host-praxis.known_device`, 180 days; a random id and an HMAC over it, the email and the password's hash, so a new password forgets every device; the one that used a reset link is known again at once) and is counted on its own, with the same delays and pauses, so someone else's failures never pause the owner on their own phone; a device known for another account counts with the email's. A success clears only its own count. A reset, a one-time password, an accepted invite, an unblock or the operator's reopen lifts a pause on the email (audit A27). Per IP: 200 per 15 minutes, counting only requests whose Turnstile token passed (audit A28). |
| Authenticator and backup codes | Per person: 5 wrong in a row lock codes for 15 minutes (at sign-in, the library's own lock). Per session, or per sign-in waiting for its code: 30 per 15 minutes per endpoint, and none at all without a cookie the library signed. No count per IP: anyone on the campus could use it up (audit A28; it was 200 per 15 minutes per IP, the library's default of 3 per 10 seconds would trip on staff sharing the college's IP). |
| Password change | Per session: 30 per 15 minutes; none at all without a session cookie the library signed. A session and the current password are needed. No count per IP, as for codes |
| Passkey requests, using a reset link, signing out | Only the API's own limit (last row): a passkey's signature or an emailed random token cannot be guessed, and a count per IP would let anyone on the campus use it up |
| Password reset by email | Per person: at most 3 emails an hour, counted under a lock per person. Per IP: 60 an hour, counting only requests whose Turnstile token passed. Turnstile on every request |
| Attendance scan | 10 per minute per student, however many sessions they sign in (built in Phase 8; counted in the API process until there is a second one); setting up a phone, 10 an hour |
| "Improve my method" | 5 per day per student, 30 per minute per session, and 30 calls to the provider per minute per tenant (built in Phase 5; the daily count and the college's minute are counted under a per-college lock, after the caller and the record are checked, so signed-out or refused calls use none of it: audit A38) |
| Live roster (attendance) | 4 open at once per person, counted in the API process; a fifth ends the oldest. Each reads the database every 2 seconds until its window closes (audit A39) |
| Phone-change request | 5 per hour per session, and 5 per hour per student counted under a lock per person however often they sign in; a newer request replaces an open one and answers the staff notices about it (audit A88) |
| Photo upload | 60 asks per hour per session (built in Phase 5) |
| Journal export | 10 per hour per student (the college's setting `journal.per_hour`), new or made again, counted by request under a lock per person, however many times they sign in; and 10 per hour per session |
| Share cards | 120 cards and 60 logged shares per hour per session (built in Phase 10) |
| Announcements | 20 published per hour per session; 20 push subscriptions per hour per session (built in Phase 9) |
| A weight for an ingredient (the Stores) | 60 per hour per session; each counts about 200 teams of waiting sheets, the rest on the next save (audit A74) |
| Any API call | 300 per minute per session. Signed out, 1,200 per minute per IP: a whole class shares the college's one IP on its first day, each phone loading the app and signing in (signing in keeps its own limits above). The app's start (`/api/bootstrap`) counts on its own: 300 per minute per session, 6,000 per minute per IP signed out, so a flood of other requests from the campus cannot stop the app loading (audit A28). What stays: someone sending more than 1,200 signed-out requests a minute from the campus's address still holds up everyone's other signed-out requests there, sign-in included, for the rest of that minute |
| The app itself: the page and its build files (`/`, `/sw.js`, `/precache.json`, `/theme.js`, `/assets/*`) | None. They come from the build folder without the database (the college is known from a one-minute cache), and each phone's service worker fetches all of them as it installs: one refused fails the install. `/readyz`, the college's manifest (`/manifest.webmanifest`, made from its branding) and everything under `/api/` keep their limits (found 5 Dec 2026, proved by an integration test: 60 phones on one address open and install the app) |

**Uploads and files**
| Upload | Accepted | Limits | Refused |
|---|---|---|---|
| Dish photo | JPEG, PNG, WebP or AVIF (an iPhone HEIC is named and refused: the server's image library cannot decode HEVC), to the API's own upload address, signed with HMAC-SHA-256 and good for 15 minutes. The phone shrinks it first whenever it can; only a phone that cannot sends the original. The server decodes it with sharp (libvips), one photo at a time, and re-encodes it as a JPEG at most 2048 px plus a 640 px copy, keeping no metadata (no EXIF or GPS); the uploaded original is deleted at once, kept or refused | 25 MB (counted as it streams in; more is cut off with 413), and 48 MB for all uploads held at once. The address's signature and expiry, and a declared size over 25 MB, are checked before any byte is read, so a forged or expired address holds none of that budget (403 or 413); a request still arriving after 5 minutes, or silent for 2, is dropped (audit A37). Uploads hold the budget from their first byte until they are answered (503, the phone retries). A photo's bytes are read from storage only when its turn to be compressed comes, one at a time with at most three waiting (503 past that), and one call per photo at a time. Worst case on the API: 48 MB of uploads, one 25 MB original and its decode (at most about 100 MB, a 16 MP progressive JPEG) over Node's baseline, within dev's 384 MB and prod's 512 MB. From the header, before decoding: 60 million pixels for a baseline JPEG (read in a stream and shrunk on load), 16 million for formats decoded whole and progressive JPEGs, 8 bits per channel only | Marked `rejected`, never served; a body that is not a photo answers 400 |
| Attendance selfie (only when the college turns it on) | JPEG, as base64 in the scan | 700,000 characters, 4 million pixels | The scan is refused |
| Anything else | Nothing: there are no parent-letter scans, documents or archives in the app | | |
- Dish photos: the phone re-encodes each photo before upload whenever it can, which drops EXIF and GPS. The server re-encodes every photo again (`apps/api/src/photo-prepare.ts`) into the photo and a small copy, keeping no metadata, so neither EXIF nor GPS is ever stored, even from an old phone that sent its original. That original waits only for the one call that compresses it, and is deleted once it has been compressed, kept or refused (a "busy" answer keeps it for the phone's retry; in any case the bucket's `incoming/` rule removes it within 2 days) (ADR-0017 amendment of 7 Dec 2026). Selfies keep the structural JPEG check without re-encoding (`cleanJpeg`).
- Files are private and served only by guarded routes after an authorisation check. On S3 the API reads each file and the guarded route serves it; the browser never gets an S3 address (ADR-0017 amendment, 7 Dec 2026).

**Secrets and supply chain**
- No secrets in the repo. Claude Code is denied read access to env and secrets files.
- Exact dependency versions. pnpm installs registry packages only, and nothing released in the last 7 days. The scans also run every night, and each run keeps a bill of materials of the image (CycloneDX). Automated update PRs are not set up (section 10).
- CI scans: Trivy on the lockfile and on the image (high and critical findings fail the nightly run and any pull request that changes what is shipped; elsewhere they are reported, ADR-0031); accepted findings live in `.trivyignore.yaml`, each scoped to one file with its reason and an end date (RUNBOOK, "A new security finding"); gitleaks over the whole history, Semgrep. Every GitHub Action is pinned to a commit hash, and every scanner image (Trivy, gitleaks, Semgrep) to a digest. The Trivy image scan and the bill of materials cover the arm64 image CI builds for each commit, and on `main` that very image is the one pushed and deployed (since 21 Dec 2026; before, a second build was deployed unscanned). Trivy reads a saved copy of the image and never gets the Docker socket, and the image's ID is checked again before the push, so no scanner can change what is deployed (audit A50). The same scan covers the database image (infra/db, its PostgreSQL base pinned by digest) and the Tunnel's cloudflared image, pinned by digest in infra/compose.yaml (audit A102).
- Time to fix a known weakness in something we ship (set 6 Dec 2026 under Kishan's delegation; his to change): critical within 48 hours, high within 7 days (14 until 21 Dec 2026; shortened with ADR-0031, which Kishan approved that day, because such a finding no longer stops a release), the rest with the next routine update. Dependencies are reviewed for updates at least every 3 months.
- The deploy pipeline holds no long-lived cloud secret (GitHub OIDC). Each deploy role may run only its own fixed SSM document, whose parameters AWS checks against a pattern; the document runs the named commit's scripts as root, and prod's refuses any commit dev has not released. Prod also needs Kishan's approval in GitHub, a human checkpoint (the PC's admin `gh` login could approve too).
- One long-lived key exists, accepted by Kishan (9 Dec 2026): `praxis-operator`, Claude's operator access from Kishan's PC, which may run shell commands as root on the one VM (dev and prod). It replaced SSH, has no other AWS right, and is rotated every 90 days or removed when no longer needed (ADR-0016 amendment).

**Logging, audit, alerts**
- Every log line is JSON, with pino's level numbers: the API's (pino), and the worker's, start-up's, the database pool's and the auth library's own (one helper, `log` in `packages/db`; the library's lines keep their message only, never the error beside it), so a newline in a message cannot split or fake a line. A request's lines carry its id, and from the moment each is known its college id and its person's id; the incoming line carries the method, path, host and the client's address (Cloudflare's `cf-connecting-ip` behind the tunnel, never the tunnel's own). Each sign-in step (password, code, backup code, passkey, password change, reset) is one line, `event: sign_in`, with its endpoint, status, the library's reason when refused, the person's id once the step passes, and at the password step the email only as a keyed hash (HMAC-SHA-256 under `AUTH_SECRET`, 16 hex characters), so wrong passwords for one account count together for the alerts while the address never shows. A refused code at sign-in names no account in its line: the library's own lock counts those per person. (Phase 13, 13k.) Never names, emails, URNs, tokens or text content. Logged URLs lose their query string, and a reset token in the path is masked.
- The API's request limit is keyed by session only when the cookie's signature is ours; anything else counts against the IP.
- Any one query of the API runs 15 seconds at most (`statement_timeout`), so a few slow ones cannot hold every connection; the worker, which does the long nightly work, has no such limit. A query cancelled there answers 503 "busy" with `Retry-After`, not a server fault, so a phone's sync tries again (a write can wait behind a large import, which holds the college's audit lock: 1,000 rows took 3.6 s on the PC). The principal's chain check, one statement over the whole log, takes its own 120 seconds.
- The audit log is append-only and hash-chained. It covers admin, permission, catalogue, marks and attendance changes.
- The principal reads it (`audit.read`, from Settings): newest first, by the start of an action's name, a person or a record, a page of 50 at a time. Some entries keep free text (a reason, a return note, feedback, a caption) that may name someone, an erased person too, and the log cannot forget it: the view shows ids, dates, numbers and short codes (statuses, field names) and "(text)" in place of any other text. The chain check reads every entry of the college and hashes it again with the insert trigger's own function: it names the first entry whose hash, link or number does not follow. The principal can run it (6 an hour); the worker runs it every night for every college, before that night's retention, logs a break as an error with ids only (`AUDIT CHAIN BROKEN college=… at=…`) for the operator's alerts, and logs the chain's head (`AUDIT CHAIN HEAD college=… seq=… hash=…`). The principal is not told by the night: they could be the one who changed it. Its limit, stated plainly: the hash has no key, so someone with the database owner's rights (past the append-only trigger) could change an entry and rewrite every hash after it, or cut the newest entries, and the check alone would pass. The head logged each night, kept 400 days in the logs outside the database, is what shows such a rewrite or cut afterwards; a keyed hash or a copy of the head kept elsewhere would show it at once (a choice for Kishan). A careless change is found at its entry, as the test proves. (Phase 13.)
- Alerts (built 9 Dec 2026; `infra/health.sh` every 15 minutes, RUNBOOK sections 4 and 10), each an email to Kishan through healthchecks.io: 5 or more errors from prod's API and worker in 16 minutes, any `AUDIT CHAIN BROKEN` line, 50 or more refused sign-in steps in 16 minutes, disk above 85%, under 10% of memory available, a container or `/readyz` still wrong after a 90-second pause (so a deploy or a reboot does not alert), a prod backup that fails or does not happen (the heartbeat), and the VM itself going quiet. Site down: UptimeRobot on prod's `/readyz`. Only names and counts leave the VM, never a log line.

## 7. Threats specific to this product

| Threat | Controls | Proof |
|---|---|---|
| Proxy attendance: forwarded QR, shared logins | Code changes every 5 s and lives 10 s at most. Scan signed by the key set up for the student. One key per student, one student per key; the key lives in one browser, not in the phone itself, so a second browser (on any phone) can be set up for an account with no key, or after a release, and the binding alone does not prove whose phone it is. A key set up in the last 14 days is marked on the roster ("New device since <date>"), and one set up after a release is flagged for 7 days. Fingerprint or face at scan: only a passkey sign-in in the last 10 minutes counts, never registering a passkey (audit A31). Optional location check, a hint only: the phone sends its own coordinates, so a script can send the college's and pass (audit A90). Live roster against headcount. Flags, never silent passes. | Tests for expired code, wrong window, second device, device bound to another student, replay, a registered passkey not counting, the roster mark |
| A student edits another student's record or the catalogue | Ownership rule in `can()`. Catalogue writes need a permission the student role lacks. | Generated authorisation matrix; isolation E2E through screen and API |
| Marks tampering | Only permitted roles write assessments. A change after sign-off needs a passkey re-check and a reason. Hash-chained audit with old and new values. The app role cannot update or delete audit rows. | Tests for each rule; chain verification job |
| A professor exceeds granted permissions | Grants are data, checked on every request, scoped to batches, with expiry. Granting is audited. | Tests per permission with and without the grant |
| Bulk scraping of student data | Students can list only their own data. Staff lists are paginated and capped (the people list: 200 by name, the answer says when there are more, and the screen searches the server for the rest). Rate limits. No public profile pages. Unguessable ids. Exports audited. | Rate-limit tests; alert on unusual read volume |
| Abuse of the AI endpoint | Sign-in required. Daily limit per student, input cap, cache, tenant ledger with warning and hard stop, provider-side spend limit. | Tests for each limit and the "AI unavailable" state |
| Inappropriate photos | Every upload is tied to a named student and audited. Staff take a photo down (`POST /api/media/:id/take-down`, a professor of the batch or the principal, with a reason, on any record, signed off or not): its files are removed, it leaves every screen, share card and showcase, a journal that printed it can no longer be downloaded and is made again without it (one being made at that moment checks its photos before it is kept, and is made again without it), and so is a bundle of the student's data (one ready to download ends at once and is made again, the student told when it is ready); at most 30 take-downs an hour per session; the take-down is audited and the student told the reason (audit A35). Share cards only after faculty review. | Takedown test (`photos.int.test.ts`); share-gate test |
| Accidental mass deletion by an admin | No instant deletion. 15-day grace with undo. Bulk actions above 5 need a passkey re-check and typed confirmation. Point-in-time restore. | Tests for grace, undo and the bulk gate; monthly restore drill |
| Account takeover | MFA for staff, passkeys, breach check, rate limits, session list and revoke. | Auth test suite |
| Tenant break-out | Section 5. | Catalog test; cross-tenant E2E on two hosts |

## 8. Data protection

- In transit: TLS at Cloudflare and to every outside service. Inside the VM, traffic between containers on the private Compose network (cloudflared to the app, the app and the worker to the database) is not encrypted today: TLS to PostgreSQL, or a recorded exception, is Kishan's decision before Phase 0B.
- At rest: encrypted EBS volume, S3 server-side encryption, backups encrypted by pgBackRest with a key also held off the VM.
- Field-level: attendance window secrets, and reset tokens on their way to the email job, are encrypted with `DATA_ENCRYPTION_KEY`. Authenticator secrets and backup codes are encrypted by the auth library with a key from `AUTH_SECRET`, so rotating it makes them unreadable (RUNBOOK section 8).
- Nothing personal is sent to the AI provider.

## 9. Testing and review

- ZAP baseline and API scan against dev, nightly and before each release: Phase 0B, once dev is live; not in CI yet.
- The reviewer subagent runs at the end of every phase. Every FAIL is fixed.
- A k6 run proves the rate limits hold under load.
- Results are written to `docs/qa/`.

## 10. Open points

- ASVS V6.3.3 asks, at Level 2, for MFA or a passkey for every user. The spec makes MFA mandatory for staff only, so students may sign in with a password alone. Decision for Kishan.
- No automatic photo moderation at launch.
- A live video relay of the attendance screen, or a photograph of a lab poster, passes. The location check does not stop it: the coordinates come from the phone, and a script can send the college's (audit A90). The professor's headcount against the live count is the control; flagging scans from outside the college's network is a possible addition for Kishan to decide (ADR-0008).
- Branch protection on a private repo may need a paid GitHub plan. Until confirmed, a local hook and the Claude rules guard `main`: changes reach it only through a pull request that Claude merges after CI is green and the reviewer passes (Kishan, 4 Dec 2026).
- The scans run every night. Automated update PRs (Dependabot) are not set up: with pnpm waiting 7 days on every release they would mostly be noise; a failing nightly scan is the signal to update. For Kishan to change if he prefers the PRs.

## 11. Keys and algorithms

Every key the app holds, what it protects and who holds it (ASVS V11.1.2).

| Key | Algorithm and use | Held by |
|---|---|---|
| `AUTH_SECRET` | The auth library signs session cookies with HMAC-SHA-256 and encrypts authenticator secrets and backup codes with XChaCha20-Poly1305 under its SHA-256. The API signs photo upload addresses with HMAC-SHA-256 | API; the worker's settings ask for it too, though it uses it only on the PC |
| `DATA_ENCRYPTION_KEY` | AES-256-GCM, a key per purpose through HKDF-SHA-256, the row's id bound in: attendance window secrets, reset tokens on their way to the email job | API and worker |
| VAPID key pair | ECDSA P-256 signs push requests; push bodies are encrypted with aes128gcm | Worker; the API serves the public key and, today, holds the private key too |
| Attendance window secret | HMAC-SHA-256 over 5-second steps (ADR-0008) | Sealed in the database, one per window |
| Device keys | ECDSA P-256, made by the phone's WebCrypto, cannot be exported; signs each scan | The phone; the API keeps the public key |
| Passkeys | WebAuthn: ES256, EdDSA or RS256 (the library's defaults) | The person's authenticator; the API keeps the public key |
| Passwords | Argon2id, 19 MiB, 2 passes, 1 lane | Hashes in the database |
| Reset and invite tokens | 32 random bytes, stored as their SHA-256 | Database |
| `TEST_API_SECRET` | Compared in constant time; the app refuses to start with it in prod | The PC and dev only |
| Database, SMTP, storage and backup secrets | Passwords and keys for those services | Env files on the VM (Phase 0B) |

Secrets are made with `openssl rand -base64 32` (RUNBOOK section 8), never typed.

## 12. Who reads and writes which fields

Field-level rules for the three default roles, as the API applies them (ASVS V8.1.2): the route's permission key, the record-level rule in `can()`, the request body (what can be written) and the response schema (what can be read). "Fresh check" means a passkey or authenticator code check in the last 10 minutes. A professor's "own batches" are the batches they teach now. Anything not listed is not readable or writable through the API. Access to another college's rows is refused by row-level security (section 5).

### Person

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| name, email, URN, roles, status, minor (yes/no), current batch, invite email state, deletion date | reads, all people | reads, themselves and the students of their own batches | — | Erased people are never listed |
| own name, email, roles, permissions (`/api/me`) | reads | reads | reads | Own account only. Nobody edits their own name or email |
| name, URN | writes | — | — | — |
| email | writes, with the fresh check | — | — | A new email ends unused invite and reset links |
| date of birth | writes: when adding a student, without the fresh check; when changing it, with the fresh check. Reads it only in a data bundle (another person's bundle needs the fresh check) | — | reads it only in their own data bundle | Stored only while the person is under 18; shown on screens only as "minor" |
| role (student or professor) | writes, when adding the person only | — | — | Adding a professor with a batch needs the fresh check |
| student's batch | writes | — | — | Target batch must be active; the old membership is closed, not changed |
| status: block, delete, unblock, restore | writes, with a reason for block and delete; never on their own account or another principal's | — | — | Block from active or invited; delete from active, invited or blocked; unblock only from blocked; restore only from deletion pending. More than 5 at once, or the sixth in 10 minutes, needs the fresh check; more than 5 at once also the typed phrase |
| invite link | writes (sends a new one) | — | — | Only while status is invited |
| one-time password | writes, with the fresh check; reads it once in the answer | — | — | Only for invited or active accounts |
| other people's sign-ins (end them all) | writes, with the fresh check; audited | — | — | — |
| own sign-ins: browser, last active, current | reads, writes (end one or all others) | reads, writes | reads, writes | Own only; never a token or IP |
| profile: gender, phone, guardian's name, relation and phone, blood group | own: reads, writes; anyone's: reads | own: reads, writes; their students': reads | own: reads, writes | What the college hides or does not ask of the person reads as empty; staff are never asked for a guardian. Writes audited by field name only; 30 an hour |
| profile settings (required, optional, hidden per group) | reads, writes; audited | — | — | `settings.manage` |
| picture: avatar (a food emoji) and photo | own: writes; anyone's: reads | own: writes; their students': reads | own: writes | The photo needs its own consent (a parent's letter too under 18) and shows only while it holds, checked each time; sent as base64 JPEG (700,000 characters), decoded again and kept as one 512 px square with no metadata; 20 photos an hour. Served `private, no-store` (as selfies), so no browser keeps a copy; lists load them lazily. Writes audited, without the image |
| picture setting (avatars, photos, or both) | reads, writes; audited | — | — | `settings.manage` |
| CSV or Excel import (same fields as adding a person) | writes, with the fresh check | — | — | The workbook is read in the browser and sent as CSV text. At most 5,000 rows a file and 1,000 new people an import |
| list export: name, email, URN, programme, batch, role, status | reads, with the fresh check; audited with the count only | — | — | Never dates of birth; erased people are left out; 10 an hour |

### Permission grant

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| permission, valid until, revoked at, created at | reads; writes with the fresh check (grant, revoke) | — | — | Only a key in `GRANTABLE` (`catalogue.edit`, `stores.read`, `stores.manage`, `functions.read`, `functions.manage`), and only to a professor; `allow` adds it, `deny` takes away one their role gives; one active answer per person and permission (a new one ends the opposite one, audited) |

### Consent

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| privacy notice accepted | reads, own and any person's; writes own | reads, writes own | reads, writes own | Append-only: an entry is never changed |
| optional purposes (social sharing, showcase name, attendance selfie, location check): on, locked, what the latest parent letter said (a new letter starts from it, audit A55) | reads, own and any person's; writes own | reads, writes own | reads, writes own | Under 18: switching on is refused until a parent's letter allows it; switching off always works |
| parent letter: date, verified, purposes given or not | writes | — | — | Only for a student under 18; the date cannot be in the future |

### Programme, batch, term, subject

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| programme: name, code, semesters | reads, writes (create, correct; archive once its batches are gone, with its subjects) | reads, programmes of own batches | — | Active items only |
| batch: name, start year, course end date, student count, terms | reads, writes (create, correct; archive once its students are in another batch, closing its teachers' memberships). A new course end needs the fresh check, and one that brings students within the erasure warning needs an explicit yes (Phase 17a). A semester's dates are corrected (its practicals refiled by date) or removed while no practical belongs to them | reads, own batches | — | Active batches only |
| batch teachers: person, name | reads; writes (add with the fresh check, remove) | reads, own batches | — | Only staff can be added |
| subject: code, name, semester | reads, writes (create, correct, archive) | reads, subjects of own batches' programmes | — | — |
| subject syllabus: dishes | reads, writes | reads | reads | An archived dish cannot be newly added |

### Dashboard

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| counts and rates: people by role and status, batches, today's sessions, submissions week by week, reviews waiting and overdue, review turnaround, attendance overall and by batch, the dishes cooked most | reads | — | — | `reports.read`; worked out in the database, college by college under row-level security |
| students under 75% attendance: id, name, current batch, rate, sessions | reads, at most 20 named, with the total | — | — | Active or invited students only. `reports.read` lists every batch, so it stays the principal's (not grantable) until a rule limits it to the batches someone teaches |

### Catalogue

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| units | reads | reads | reads | — |
| ingredient: name, other names, default unit, category, status, used-by count | reads, writes | reads, writes (by default; not after the principal's deny grant) | reads | Archived items are listed only when asked for. Nothing is deleted |
| dish: code, name, base pax, cooking time, temperature, portion size and unit, lines (ingredient, quantity, unit, mise en place), status | reads, writes | reads, writes (unless denied) | reads | Same. A save from a stale copy is refused (409, audit A23) |
| Excel import and export (the same fields as above) | export reads; check (a dry run) reads; import writes, with the fresh check | export reads; check and import (unless denied) | export reads (the same lists it already reads; the screen offers Excel only to editors) | The workbook is read in the browser and sent as CSV text: at most 5,000 rows a sheet, 400,000 and 500,000 characters, 1 MB in all. The check allows 30 an hour, the import 10. With "update", every column must be there, so a missing one cannot empty a field. Each change is audited as if made on the screen; the import writes its entries together at its end, so the college's audit chain is locked for moments, and a check writes none |
| ingredient request: name, lines waiting, date | reads; writes (add, merge, reject with a note) | reads, writes (unless denied) | writes (made by asking for a free-text name on a record line); sees its status on their own line | Only an open request can be resolved; at most 20 open per student that a record uses, and 60 made per student in a day |

### Session

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| kind, batch, subject, day, start time, upload window, upload closes at, alternate dish allowed, copied from, status, menu | reads, all batches | reads, own batches | reads, own batch | A cancelled session is not found by anyone |
| lab, end time, pax, publish state and time, clash booked anyway; each dish's course, pax, team size and note (Phase 15d) | reads, all batches | reads, own batches | reads, own batch, published only | A draft, or one scheduled for later, is not found by students |
| places taken on each dish (a count), and on each of its teams (a count per team, Phase 21a), picking closes at (Phase 15e) | reads, all batches | reads, own batches | reads, own batch, published only | A count only, never who |
| live view: each dish's students by name, each sheet's status, lines without a price, photos; students with no dish (Phase 15f) | reads, all batches | reads, own batches | — | `sessions.manage` on the session's batch |
| subject, day, start time, upload window minutes, alternate dish allowed, menu | writes, all batches | writes, own batches | — | Not on a cancelled session. Batch must be active when planning |
| lab, end time, pax, publish (now, at a time, draft), book anyway; each dish's course, pax, team size and note | writes, all batches | writes, own batches | — | Up to 40 dishes, none from a course the college does not offer; a published practical stays published; a dish students have started stays; a lab clash needs book anyway, recorded |
| kind, batch | writes, on create only | writes, on create only, own batches | — | Fixed afterwards |
| upload window extension (minutes from now) | writes | writes, own batches | — | Not on a cancelled session |
| status (cancel) | writes | writes, own batches | — | One way: a cancelled session is not reopened |

### Work record

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| the whole record: header, ingredient lines, method, notes, status, sign-off, late flag, return note | reads, all | reads, own batches | reads, own only | Readable in every status, drafts too |
| session, dish (on create) | — | — | writes | Student must be in the session's batch now; kitchen lab only; session not cancelled and published; dish on the menu, or in the subject's syllabus when the session allows another dish; while picking is open (`practical.picking_minutes` after the start), and a place is free on a menu dish with a team size (Phase 15e) |
| all of a student's own sheets at once, for their Word file (Phase 15i) | — | — | reads, own only | Each sheet as the sheet's own route shows it: a review only once signed off. 10 an hour per sign-in |
| a student's sheet for a menu dish, or a syllabus dish when the session allows another dish (J4.5) (on create, "put on a dish") | writes, all batches | writes, own batches | — | Student in the batch now; published kitchen lab; after picking has closed or past the places too (Phase 15e). Audited as `record.assigned` |
| the team a sheet is in on its dish: who cooked together (Phase 21a) | writes, all batches (`POST /api/records/:id/team`, and on "put on a dish") | writes, own batches | writes on create only, own sheet: a team already on the dish, or one of their own; cannot change it afterwards | `sessions.manage` on the session's batch to change it; not on a cancelled session; audited (`record.team_changed`). A student sees the teams of a dish as counts, never who |
| removing a sheet nothing is on (no change, no photo, never submitted), which gives its place back (audit A8) | removes, all batches (`DELETE /api/records/:id`) | removes, own batches | removes their own while picking is open | Under the dish's places lock; refused for a sheet with anything on it, on a cancelled practical, or in a team the stores keep as recorded; audited (`record.removed`, ids only) |
| pax, record date, cooking time, temperature, yield, portion size and unit | — | — | writes, own | Draft only |
| method, notes | — | — | writes, own | Draft only |
| ingredient lines: ingredient or free-text name, quantity, unit, mise en place, order | — | — | writes, own | Draft only; up to 200 lines |
| sheet number, dish name, base pax, semester | reads | reads | reads | Set by the server when the record is made; nobody writes them |
| status, submitted at, sign-off name, late flag (submit) | — | — | writes, own, by submitting | Draft only; needs a method, at least one line and every quantity. Name, time and late flag are set by the server |
| return note, returned at | reads | reads, writes (return for correction), own batches | reads, own | Only a submitted record can be returned; it becomes a draft again |
| AI rewrite of the method | — | — | writes, own | Draft only; college's settings `ai.enabled`, `ai.daily_limit`, monthly budget |

### Record photos

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| photo, credit, captured at, late flag | reads, all | reads, own batches | reads, own | Only a ready photo is served |
| new photo: file, captured at, credit | — | — | writes, own | Draft only; while the session's upload window is open, or for a photo taken while it was (flagged late); up to the college's limit per dish |
| remove a photo | — | — | writes, own | Draft only |

### Review

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| feedback, sign-off name and time, status | reads, through the record | reads, own batches | reads, own | Student: only after sign-off |
| rating | reads, through the record | reads, own batches | reads, own | Student: only after sign-off, and only when `marking.enabled` and `marking.show_rating` are on; otherwise absent |
| marks awarded, marks maximum | reads, through the record | reads, own batches | reads, own | Student: only after sign-off, and only when `marking.enabled` and `marking.show_marks` are on; otherwise absent |
| rating, marks, feedback (draft review) | — | writes, own batches | — | Record submitted or reviewed, never a draft; review not yet signed off. `marking.enabled` off: feedback only. Marks up to `marking.marks_max` |
| sign-off | — | writes, own batches | — | Needs the professor's check once per marking run (ADR-0018). Record becomes reviewed |
| rating, marks, feedback after sign-off (amend) | — | writes, own batches | — | Needs the fresh check and a reason; old and new values audited |
| review queue: student name, URN, dish, session, sheet number, submitted at, late flag, review summary | — | reads, own batches | — | Submitted and reviewed records only |

### Attendance

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| roster: students' name and URN, and the date their attendance key was set up when in the last 14 days; entry status, method, marked at, flags, verified, location result (inside or outside), has selfie, correction reason | reads, all batches | reads, own batches | — | — |
| entry status with a reason (correction) | writes | writes, own batches | — | Student must be in the class; a reason is required; kept in the entry's history |
| entry history: from, to, by, reason, when | reads | reads, own batches | — | — |
| selfie | reads | reads, own batches | — | Only while the student's selfie consent is on and the photo is not past its delete date; each view audited |
| attendance window: open, close, rotating code | reads, writes | reads, writes, own batches | — | One open window per session; setting `attendance.window_minutes` |
| own entry by scan: code, phone signature, position, selfie | — | — | writes, own; reads the answer (status, time, flags) | Window open; current code; the student's own phone; student in the class. Position is used once and not stored, and only with that student's location consent; the selfie is kept only with their selfie consent (under 18: a parent's letter too); without consent the scan is flagged, not refused. Settings `attendance.user_verification`, `attendance.location`, `attendance.selfie` add flags, not refusals |
| student's phone: key thumbprint, bound at | writes (release, with a reason) | writes (release, with a reason), students of own batches | reads, writes (set up), own | One phone per student; a second needs a release |
| phone-change request: new key, status | reads, writes (approve, decline) | reads, writes (approve, decline), students of own batches | writes (ask, from the new phone), own | A key bound to another student is refused at the ask and again at approval; audited; the pushed title names no student (Phase 17d) |

### Journal export

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| design, records chosen | — | — | writes, own | Only own records that are submitted or reviewed; setting `journal.per_hour` |
| status, record count, pages, size, error, created, expires | — | — | reads, own | — |
| the PDF file | — | — | reads, own | Only when ready and not expired |
| make again | — | — | writes, own | Only when failed or expired |

### Share

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| share card: photo, design, platform, with name | — | — | writes, reads the picture, own records | Needs the student's sharing consent (under 18: a parent's letter too), a record that is not a draft, a photo of that record. Setting `sharing.reviewed_only`: reviewed records only. Under 18: no name |
| share event: platform, design, method, with name | — | — | writes, own | Same conditions. The caption is never sent. No route reads events back |

### Showcase pick

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| picked, caption, count, limit (on a record) | reads, writes, all batches | reads, writes, own batches | — | Reviewed records only; setting `showcase.picks_per_dish` per dish and batch |
| remove a pick | writes | writes, own batches | — | — |
| a dish's picks: caption, batch name, photos | reads | — | reads | Only picks whose record is still reviewed; never a pick from one of the viewer's own current batches |
| student's name on a pick | reads | — | reads | Only while that student's showcase-name consent is on and their account is active |
| the rest of the picked record | as under Work record | as under Work record | — | — |

### Announcement and inbox

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| title, body, audience (everyone, a role, a batch) | reads, writes (publish) | — | — | Role or batch must be the college's own; not editable after publishing |
| recipients, read count, readers (name, role, read at) | reads | — | — | — |
| own inbox copy: type, title, body, link, created, read at | reads; writes read at | reads; writes read at | reads; writes read at | Own only; only people in the audience get a copy |
| own push subscription | writes | writes | writes | Own browser and sign-in only |

### Rights request

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| type, details | reads, all; writes own, or on a person's behalf | reads, writes, own | reads, writes, own | Fixed once raised |
| person, raised on behalf, due date, created at | reads, all | reads, own | reads, own | Set by the server |
| status, resolution, resolved at | reads, writes | reads, own | reads, own | In progress, resolved or rejected; closing needs a resolution text; a closed request cannot be changed |
| bundle: make it | writes, with the fresh check | — | — | Access requests only; request not closed; none ready or being made |
| bundle: status, expires at | reads | reads, own | reads, own | — |
| bundle: the file | reads, with the fresh check when it is someone else's | reads, own | reads, own | Only while ready and not expired (7 days); each download audited |

### Stores (Phase 21b)

| Fields | Principal | Stores Manager | Professor, student | Depends on |
|---|---|---|---|---|
| a store's name, main store or not, archived or not, the labs that use it | reads, writes (`settings.manage`) | reads, active stores only | — | The main store cannot be archived; an archived store's labs go back to the main store. Audited (`store.created`, `store.changed`, `lab.store_changed`) |
| who manages a store | reads, writes (`settings.manage`, after a fresh passkey or code check) | reads only whether the store is theirs (`mine`), never who else manages it | — | Only active people who hold `stores.manage`; audited (`store.managers_changed`) |
| who may be given a store (name and email) | reads | — | — | Active or invited people with `stores.manage` |

| an ingredient's stock and worth in a store; its register: deliveries (bill, supplier, what was paid), wastage, counts, corrections, who recorded each and when (Phase 21c) | reads, every store, archived ones too | reads, active stores (`stores.read`) | — | Stores turned on |
| a delivery, wastage, a count, a correction | writes, every store | writes, the stores given them (`stores.manage`) | — | Active store only. Entries are only added: the app role may not update or delete them (database grants); a correction undoes one entry once, with a reason. Each change of a store's stock takes the store's lock, so the weighted average is exact. Not in the audit log: the register is itself the record, with who and when |

| what a practical used (Phase 21d): written by the server when a sheet is submitted or returned, a student moves team, or the practical is cancelled or moved to another lab, never by a person; with a count's share of it where a count of the shelf since the practical started already took it in (ADR-0033) | reads | reads: day, dish and team number only, never a student | — | No student's id, name or email reaches the stores (tested). Not undone by hand |
| not counted yet: ingredient, kind of unit, number of sheets | reads | reads | — | Counts only, no names. At most 200 of each kind, and the answer says when there are more (audit A73) |
| an ingredient's minimum in a store, and whether it is low (Phase 21e) | reads, writes | reads; writes in the stores given them | — | |
| coming practicals drawing from a store: day, time, lab, batch name, dishes; the estimated need per ingredient (Phase 21e) | reads | reads | — | No student, no sheet |
| an ingredient's conversion ("1 piece is 100 g") | reads, writes | reads; writes with `stores.manage` | — | Audited (`ingredient.conversion_set`); counts the waiting lines at once, about 200 teams a save, and says how many wait; 60 saves an hour (audit A74) |

A professor given `stores.read` or `stores.manage` by the principal's grant is treated as a Stores Manager for these rows.

### Functions (Phase 23a)

| Fields | Principal | Professor with the grant | Chef, other professors, students, Stores Manager | Depends on |
|---|---|---|---|---|
| every field of a function, its menu, its history | reads, writes | reads, writes (every function of the college: planners cover for each other, and each change is audited) | — (a chef's list is empty; a function's address answers 404) | Not while completed or cancelled. A save from a stale copy is refused (409) |
| the booking party's name, billing address, booked by, mobile | reads, writes | reads, writes | — | Never written to the audit log (it records which terms changed) or to an inbox entry |
| status: send, cancel, copy | yes | yes | — | Send only when complete; cancel with a reason |
| status: permit, refuse, withdraw | yes (`functions.permit`) | — | — | Refuse and withdraw with a reason; the planner is told |
| who may be put in charge (name) | reads | reads | — | Active or invited people who hold `functions.manage` |

### A function's team (Phase 23b)

| Fields | Principal, professor with the grant | Someone on the function's team | Anyone else | Depends on |
|---|---|---|---|---|
| nature, date, timings, venue, guests, seating, service, menu, in charge, number, status | reads, writes | reads | — (404) | The team reads from the moment they are put on, whatever the status |
| booking party, billing, mobile, payment, price, VIPs, the planners' note, the cost estimate | reads, writes | — | — | Never in the team's answer: the API builds it from its own list of fields |
| the arrangements (free text) | reads, writes | staff read; students do not | — | |
| about what the menu needs | reads, with its cost | the kitchen duties read, without cost | — | An estimate from the Catalogue's recipes |
| the team: name, duty | reads, writes one person at a time (`PUT` and `DELETE /api/functions/:id/team/:userId`) | reads | — | Only active or invited students, professors, chefs and principals of the college; a duty in use. Audited with ids only (`function.team_changed`). A completed function's team is corrected only by those who plan: someone put on with what they did, or taken off, never a duty changed; audited as `function.team_corrected`, the person told (audit A43). A cancelled function's team stays as it is |
| a team member's URN and batch, who has read it, the closing | reads | — | — | |
| finding people (`GET /api/functions/people`): name, URN, batch of any student, and staff | reads | — | — | Wider than a professor's own batches: the principal's "Plan functions" switch says so. At least two letters; 20 results |
| updates | reads all, adds notes | reads those addressed to the team, or to the kitchen if theirs is a kitchen duty | — | The server's entries name no one |
| duties | reads, adds, archives, marks as kitchen (`functions.manage`) | — | — | Audited |
| "I have read this" | — | writes their own | — | |

### A function's prospectus (Phase 23c)

| Fields | Principal, professor with the grant | Someone on the team, anyone else | Depends on |
|---|---|---|---|
| issued versions: number, when, by whom, the signed-copy tick | reads | — (404) | |
| issue a version | writes (`functions.manage`) | — | Only while the function is permitted and no change waits; refused when nothing on the paper changed. Audited (`function.issued`) |
| the signed-copy tick | writes (`functions.manage`) | — | On one version; audited (`function.signed_copy`) |
| the prospectus as a PDF (a version, or the working plan), and a period's as one PDF | reads | — | Carries the booking party's details: only for those who may read them on screen. Made on request, never stored; `cache-control: private, no-store`; rate-limited; each print audited (`function.printed`, `function.printed_many`) |
| `functions.print_notes` | the principal writes; planners read | — | Audited |

### Completing a function, records and reports (Phase 23d and 23e)

| Fields | Principal, professor with the grant | The person themselves | A professor of the student's batch | Anyone else | Depends on |
|---|---|---|---|---|---|
| completing: each person's outcome and hours, the guests who came | writes (`POST /api/functions/:id/close`) | — | — | — | Permitted, its day come, no change waiting; every person on the team said; refused (409 `stale`) when made from a copy someone has since completed or corrected (audit A44). Audited with ids (`function.completed`). Never written to attendance |
| a person's record of functions (and its paper) | reads anyone's | reads their own | reads their students' (`visibleTo`, as for a person's sheet) | — (404) | Confirmed work at completed functions only; nothing of the customer |
| the register, the report of who did what, and their papers | reads | — | — | — (404) | Carry the booking party's name and every student's name, URN and batch: only for those who may already read them. Papers are made on request, never stored, rate-limited, audited |
| the functions to come, for the stores (`GET /api/stores/functions`) | only with `stores.read` (the principal has it; a planner without it gets 403) | — | — | whoever holds `stores.read` reads; others 403 | Day, venue, nature, guests, menu and what it needs; never the customer or the team. Empty while the stores or Functions are off. At most 80, and the answer says when there are more (audit A46) |

### A function and the stores (Phase 24)

| Fields | Principal | Whoever keeps the store (`stores.manage` and named on it) | Others with `stores.read` | Those who plan functions | Depends on |
|---|---|---|---|---|---|
| a function's day, venue, nature, guests, menu, needs, the store's stock of each need, what that store gave out | reads | reads | reads | only with `stores.read` | Functions of the last week and the next two whose permission stands or that were held; and, for the store that still has something out for it, a function that is off or outside those days, marked as such, until everything is back. The store id is checked as on the stock list (404 if missing, or archived for anyone but the principal). Never the customer, the price or the team |
| give out for a function (`POST /api/stores/:id/issues`, `issued`) | yes | yes | — (403) | — | Only while the function's permission stands or it was held (409 otherwise); the function is read under a lock, so a withdrawal at the same moment waits or is seen; another college's function is 404 |
| take back from a function (`returned`) | yes | yes | — (403) | — | Never more than is out for that function from that store; whatever became of the function |
| what the stores gave out for a function, in rupees | reads | — | — | reads (on the function and in the register) | Not in the team's or the chef's answer, nor in the stores' |

A menu line's dish and course are looked up inside the college (row-level security): another college's id is refused (400) and nothing of the save is kept. The notices to those who keep a store name the function by kind, day and number only.

### College settings

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| `marking.enabled`, `marking.show_rating`, `marking.show_marks`, `marking.marks_max` | reads, writes | reads `enabled` and `marks_max` on the review screen | — | Changes are audited |
| `sharing.reviewed_only` | reads, writes | — | — | Changes are audited |
| `attendance.window_minutes`, `attendance.auto_minutes`, `attendance.user_verification`, `attendance.location`, `attendance.latitude`, `attendance.longitude`, `attendance.radius_m`, `attendance.selfie` | reads, writes | reads the three options on an open window | reads the three options on the scan screen | The location check needs a place and at least 50 metres. Changes are audited |
| `practical.picking_minutes` | reads, writes (0 to 1440; 0 never closes) | — | — | Changes are audited. Students see only its effect, the time picking closes |
| `functions.enabled`, `functions.number_prefix` (Phase 23a) | reads, writes | reads whether it is on and the prefix, with the grant | — | Changes are audited. Those who hold `functions.read` read whether it is on |
| `stores.enabled` (Phase 21b), `costing.default_rate` (Phase 21e) | reads, writes | — | — | Changes are audited; turning the stores on makes the college's main store and sets `stores.counted_from` (no practical before it is counted). Those who hold `stores.read` read whether the stores are on. Students see only the effect of the rate choice: the price a new sheet starts with |
| `appearance.default_theme` | reads, writes (a theme's key) | reads | reads | Public on the college's host (the start-up answer), like the college's name. Changes are audited |
| `showcase.picks_per_dish` | reads, writes (1 to 12) | reads (on a record's showcase panel) | — | Changes are audited. A lower number removes nothing; it stops new picks |
| `journal.per_hour`, `ai.*`, `erasure.statutory_hold_days`, `retention.after_course_days` | — | — | — | Used by the server only; no API route reads or writes them |
| college name, short name, app name, accent colour | reads | reads | reads | Public on the college's host; no API route writes them |

### Audit log

| Fields | Principal | Professor | Student | Depends on |
|---|---|---|---|---|
| sequence, time, actor kind, actor (id, name), action, entity type and id, before, after | reads | — | — | Free text in before and after is shown as "(text)"; ids, dates, numbers and short codes are shown |
| chain check: entries checked, first broken entry | reads | — | — | — |
| any entry | — | — | — | Nobody writes or changes an entry through the API; the server appends |

## 13. Log inventory

What is logged, in which layer, where it goes, how long it is kept and who reads it (ASVS V16.1.1). Storage, retention on the VM and access are set up in Phase 0B; until then every line goes to standard output on the PC.

| Log | Written by | What a line holds | Never holds | Kept | Read by |
|---|---|---|---|---|---|
| Request log | API (pino JSON, standard output) | Time, request id, method, path without query string, host, client address, status, duration; the college id and the person's id once known | Names, emails, URNs, cookies, tokens, request or answer bodies | 400 days on the VM: Docker keeps up to 100 MB a service between releases, and every release and rollback first copies each container's log, compressed and root-only, to `/opt/praxis/<env>/logs`, deleted after 400 days by the 15-minute health check (audit A12). Not yet: a copy outside the VM (S3 Mumbai), so a lost VM loses them, a service writing more than 100 MB between releases loses its oldest lines, and the last seconds a replaced container writes after the copy are not kept (Kishan to decide) | KodSpot's operator, through SSM on the VM |
| SES reports | API, in the request log (`SES report recorded`) | The college id, the email's id, `bounced` or `complained` | The address, anything else from the report | As the request log | KodSpot's operator |
| Sign-in steps | API, in the request log (`event: sign_in`) | Endpoint, status, the library's reason, the person's id once a step passes, the email as a keyed hash | The email, the password, codes | As the request log | KodSpot's operator; the sign-in failure alert (Phase 0B) |
| Refusals and faults | API, in the request log | A refused permission (person, permission, route); a failed request (a database error's code, constraint and table only; other errors with their stack) | A database error's message or detail, which can quote a value | As the request log | KodSpot's operator; the error alert and Bugsink (Phase 0B) |
| Worker log | Worker (JSON, standard output) | Time, level, and a message with ids: a job that failed or was dropped, one line per college for the night's retention, the audit chain's head and any break; a queue or connection-pool fault with the driver's own message (a host or a port, no values of ours). The API's start-up writes the same two kinds | Names, emails, addresses of recipients, content | As the request log | KodSpot's operator; the chain-break and backup alerts (Phase 0B) |
| Auth library | API, through the same helper | The library's own message, such as "Invalid password" | The error object beside it | As the request log | KodSpot's operator |
| Audit log | Database table `audit_log`, append-only and hash-chained | Who did what to which record, when, with before and after values and the request id; staff-typed reasons | Passwords, tokens | With the college's data; see PRIVACY.md section 7 | The principal (ids and codes only, free text shown as "(text)"); KodSpot's operator on request |
| Status history | Database table `status_events` | Each change of status of a person, record, session or request, with its reason | | With the record it belongs to | The college's staff, on the record's screens |
| Edge log | Cloudflare (Phase 0B) | Each request's address, path and query string, country, status | Bodies | As Cloudflare's plan keeps it | KodSpot, in the Cloudflare dashboard |
| Database server log | PostgreSQL on the VM (Phase 0B) | Start-up, errors, slow statements without their values (`log_parameter_max_length = 0`, to be set) | Statement values | 400 days with the others | KodSpot's operator |

Nothing else writes logs: the web app sends no analytics or error reports to a third party, and the build has no tracker.

## Lab poster (Phase 16a)

A lab's printed attendance poster (ADR-0027) carries a code that is not secret: it is on the wall. It names the lab, never a student or a practical; the server decides the practical from the student's batch, the lab and the time, and the scan is still signed by the student's one registered phone, over a moment the server gave that student less than 2 minutes before (so a signed scan cannot be replayed later), with the college's fingerprint-or-face, location and selfie options flagged as for any scan. A photograph of the poster works from anywhere (accepted by Kishan, 14 Dec 2026); the professor's live count is the safeguard. The optional location check is a hint, not a safeguard: the phone reports its own position, and a script can report the college's (audit A90). Printing is for `academic.manage`; replacing a poster needs a fresh passkey or code check and is audited. Codes are 16 random bytes; a replaced code is refused at once.

## Lab screen (Phase 15g)

The lab screen (`POST /api/sessions/:id/attendance/screen`, staff with `attendance.manage` on the class) gets only the code the server made for the current step, when the window closes, and how many are present: never the window's secret, never names, URNs or flags. A photograph or a copy of what it shows is a code that lives 10 seconds at most, as for the professor's own screen. It stops asking the server once attendance is closed and its time around the start has passed.

A lab's own screen (Kishan, 14 Dec 2026; ADR-0026) needs no staff account: the principal registers it under Academic › Labs and gets a one-time code (8 characters from 31, 15 minutes, stored hashed); the device types it once at `/lab-screen` (every wrong code tried in the college counts against each code waiting there, and a code is locked after 1,000, so one address has at most about a 1 in 47 million chance per code, the most guesses the API takes from it in 15 minutes; the right code is checked first and always pairs unless its code was locked, so a student on the campus's shared address cannot use up the principal's tries, audit A57; past 50 wrong codes in 15 minutes an address is answered "too many" and its further ones are not counted, so one address alone cannot lock a code while it lives) and gets a token of its own in an HttpOnly, SameSite=Strict, host-only cookie (only `__Host-praxis.lab` is read on https), stored hashed. The token is read only by `POST /api/lab-screen/now`, which returns that lab's current practical's code and counts, nothing else; every other route treats the device as signed out. Every minute a new token is offered; it takes over only when the device sends it back, so an answer lost on the way never locks a screen out, and an offer not taken up in 30 seconds is replaced. The token it replaced is accepted for 30 seconds more; after that, while the current token is in use, it is refused (409, nothing switched off), and once the current one has been quiet for 90 seconds it becomes current again (a browser restarting from its cookie file after a power cut; audited as `lab_screen.fell_back`). A spent token coming back (the last 50 are remembered, hashed) means two devices held the cookie, so the screen is switched off and `lab_screen.cloned` is audited. A screen of an archived lab is refused. The window it opens has no staff member as its opener: `opened_by` is empty, `lab_screen_id` names the screen, and the audit entry's actor is the system. The principal switches a screen off when a device is lost or replaced. The per-practical screen (`/sessions/:id/screen`) stays for a professor's own phone.