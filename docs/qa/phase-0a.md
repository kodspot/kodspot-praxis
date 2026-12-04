# Phase 0A report: foundation on the PC

4 Dec 2026. Branch `phase-0a-foundation`, pull request #3. Synthetic data only.

## Result

The foundation runs end to end on the dev PC with no Docker and no cloud account: database with row-level security, auth with MFA and passkeys, the API, the web app with three visual directions, browser tests, CI, the Docker image and the measurements. One exit criterion needs Kishan: picking the visual direction.

| Exit criterion (PLAN.md) | Status | Evidence |
|---|---|---|
| `pnpm test:all` green on the local stack | Done | Summary below |
| Typst targets set from measurement, or ADR-0006 revisited | Done | ADR-0006 measurement section; CI job "Render and grammar measurements" |
| Visual direction picked | **Needs Kishan** | Open `/dev/ui` on your phone and press "Use this look on this device" |
| Reviewer PASS | Done, at the fifth review | Review section below |
| This file | Done | |

## Evidence

`pnpm test:all` on 4 Dec 2026, after the review fixes:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            27 tests
PASS  Integration     63 tests
PASS  Browser         31 tests (phone, laptop, offline)
```

CI on GitHub runs the same layers plus: security scans (gitleaks, Semgrep, Trivy on the source), the Docker image (build, start, `/healthz`, Trivy on the image, runs as the non-root user), and the measurements on an arm64 runner like the VM.

### What the tests prove

- **Tenant isolation:** every tenant table has `tenant_id`, forced row-level security and only the tenant policy (catalog test, shown to fail on a table without them); every reference between tenant tables includes `tenant_id`; 200 interleaved requests from two colleges on two connections never mix; a reference to another college's row is refused even for the platform role; the same email in two colleges signs in only at its own host; a college's session cookie is refused at another college's host (API test and browser test).
- **Migrations:** every migration runs up, all the way down and up again on every integration run; CI checks `schema.sql` and the generated types match the migrations.
- **Audit log:** concurrent writes chain into one unbroken sequence per college; a changed row is detected, and so is text moved from one field into the next; updates and deletes are refused even for the platform role; platform and job entries cannot name a person; creating a college is recorded, with the platform as the actor.
- **Auth:** right password works, wrong password and unknown email look the same; no public sign-up; delays from the third failure and a pause after five, for unknown emails too; blocked accounts refused after the password check and their sessions ended; forced new password ends other sessions; passwords under 12 characters refused; breach check sends only 5 hash characters; Turnstile checked against a local stand-in; staff idle and absolute session limits; staff must set up an authenticator app or passkey, then need it at sign-in (real TOTP codes); passkey options bound to the exact host with user verification required; passkey enrolment and passkey sign-in in Chromium with a virtual authenticator; once an account has a second factor, a password-only session cannot add, remove or swap factors; parallel wrong passwords still get only 5 tries; codes typed inside a session lock after 5 wrong ones; setting up an authenticator app ends earlier password-only sessions, and any staff session that has not checked its factor is held at the check; while a forced step is pending only that step's endpoints answer; the library's unused endpoints (update-user, list-sessions, get-session, revoking) answer 404, also through '..' in the path; the forced new password must differ from the old one; sessions are listed without tokens and ended whatever their age; the rate-limit key trusts only a cookie we signed.
- **Platform:** unknown hosts refused, and a college's host in capitals or with a port behind the tunnel too; logged URLs lose query strings and reset tokens; state-changing requests from another origin or none refused; security headers present; a route without a permission cannot register, also when added straight to Fastify around the router; the authorisation matrix refuses every guarded route signed out and with another college's session; the dev-only test API needs its secret and does not exist in prod; the built web app is served with the college's name, hashed files cached, paths kept inside the build (four escape spellings tried against a file next to it), unknown API paths answer 404.
- **Web:** sign-in, wrong password, forced password, passkey flow, "where you are signed in" and "sign out everywhere else"; the app opens offline from the service worker; axe finds no serious or critical issue on the sign-in page and on every `/dev/ui` screen in every direction, light and dark, on phone and laptop.

### Measurements (arm64 CI runner, like the VM)

| What | Result | Decision |
|---|---|---|
| Typst, 30-dish journal, 90 photos at 2048 px | 2.5 s, 1,003 MB peak, 47 MB PDF; killed under 768 MB | Never embed screen-size photos |
| Typst, same journal, photos at 1200 px | 1.2 s, 381 MB peak, 17 MB PDF; fits 768 MB | PDFs embed a 1200 px print variant (ADR-0006) |
| Harper grammar checker | 19.7 MB, 6.9 MB with Brotli; 0.9 s set-up; 5.9 ms per check | Loads only when the student asks (ADR-0007) |
| First-load JavaScript | 167.6 KB compressed (budget 170 KB) | Animation engine, design preview and security screen load later |

### Browser QA script (PLAN.md Phase 0A)

| Step | Result |
|---|---|
| Sign in as each role at phone and laptop widths | Student and professor by browser test on both widths; principal shares the staff path (tested by API) |
| Wrong password until locked | API test; the browser shows the generic message |
| Enrol MFA | Authenticator app by API test with real codes; passkey by browser test |
| Add and use a passkey | Browser test with a virtual authenticator |
| List and revoke sessions | Browser test across two devices |
| Every component in every state at `/dev/ui`, light and dark | axe on all six screens, three directions, both modes; screenshots checked by eye in all three directions |
| Load the shell with the network off | Browser test against the production build |
| Open college B's host with college A's cookie | API test and browser test |

## Found and fixed during the phase

- **MFA bypass (security).** A password-only session could add a passkey or turn on an authenticator app even when the account already had a second factor, so a stolen password could walk past MFA. Now, once an account has a factor, changing factors needs a passkey or code check from the last 10 minutes. Integration test added.
- **Rate limit that would lock out a class.** SECURITY.md said 20 sign-ins per 15 minutes per IP; a whole class shares the college's one IP. Per-IP limits raised; per-account limits do the protecting.
- **Supply chain.** Workbox's build tool depends on a fork published without its earlier provenance; pnpm's trust policy refused it. Replaced by a hand-written service worker (ADR-0004). All dependencies must be 7 days old before install.
- **Image vulnerabilities.** Trivy found 25 high issues, all in npm's own packages inside the base image, plus Debian updates. The image drops npm and takes the updates.
- **From the ASVS checklist:** no-store on API responses, refused access logged, design preview and test API absent in prod, source maps out of the public build, a sessions screen.
- **Accessibility:** a scrolling dish row not reachable by keyboard; two contrast failures in Pass light and Glasshouse dark.
- **Platform-role queries.** The seed found that a lookup by role key with the platform role (which bypasses row-level security) picked another college's role; the composite foreign key refused the insert. Platform-role code now filters by the current college explicitly.

## Review

The reviewer agent read the whole diff against SPEC, DATA_MODEL, SECURITY and PRIVACY, including Better Auth's own code where its behaviour mattered.

**First review: FAIL** (2 high, 6 medium, 6 low, plus weak tests, data-model gaps and spec gaps). All fixed on this branch:

| # | Finding | Fix |
|---|---|---|
| 1 | High: once a staff member turned on an authenticator app, their older password-only sessions (or a "trusted device" one) had full access | Any staff session that has not checked its factor is held at the check; setting up the app, or its code at sign-in, ends sessions that never checked one |
| 2 | High: a session still waiting for its check could call every auth endpoint, including change-password, list-sessions (other devices' tokens) and update-user | Allow-list of the auth endpoints the app uses; while a forced step is pending, only that step's endpoints and sign-out |
| 3 | Medium: the auth instance was cached per raw Host header, so case and port variants grew memory without limit | One spelling per college: lower case, no port behind the tunnel; the cache keys on the normalised origin |
| 4 | Medium: the sign-in lock read the count before checking the password, so a parallel burst got about 200 guesses instead of 5 | Each attempt is counted, under a row lock, before the password is checked |
| 5 | Medium: codes typed inside a session were never counted, so a stolen session could guess the authenticator code | Counted the same way; 5 wrong lock codes for 15 minutes |
| 6 | Medium: the library's 24-hour "fresh session" rule broke the session list and passkey set-up for most of a student's 30 days | Our own session routes (ids only, no tokens); the library rule off, the 10-minute check guards factor changes |
| 7 | Medium: `can()` passed when a record-level rule existed but no record was given | It refuses; the router uses a separate `hasPermission()` |
| 8 | Medium: creating a college and its principal wrote no audit entry, and a platform actor could not be recorded | `actor_kind` (user, platform, system) in a new migration; the CLI writes the entries in the same transaction |
| 9 | Low: the forced new password could equal the one-time password | Refused, with a test |
| 10 | Low: a made-up session cookie gave a fresh rate-limit allowance on every request | Only a cookie whose signature is ours keys by session |
| 11 | Low: reset tokens would have reached the request log | URLs logged without query strings; the path token masked |
| 12 | Low: a dropped idle database connection would end the API process | The pool's error is logged |
| 13 | Low: the audit hash input was ambiguous between neighbouring fields | The hash covers the row as one JSON array (same new migration) |
| 14 | Low: the healer guard missed matchers on their own line, and skipped or parked tests | Both caught, with tests; the healer agent no longer parks tests |
| 15 | Tests that proved less than their names (path escape, route registry, strong-session check) | Rewritten as listed under "What the tests prove" |
| 16 | Auth and access fields missing from the PII inventory | Added to DATA_MODEL section 8 |
| 17 | Sign-in, password and security screens had no offline state; buttons spun forever offline | Offline banner on every auth screen; every auth call shows a message when the network fails |
| 18 | Merge rule and deliverables not recorded | See "Changes from the approved plan" |

Found while fixing: Better Auth allows 3 password changes per 10 seconds per IP by default, which would turn away a class making its forced first change together from the college's one IP. Raised to 200 per 15 minutes per IP, like sign-in.

**Second review: FAIL.** All 18 findings confirmed fixed. It found two medium and five low problems that the fixes introduced or left, all fixed:

| # | Finding | Fix |
|---|---|---|
| M1 | Backup codes could not be used anywhere: the allow-list refused their endpoint and no screen took one | Allowed at sign-in and at the staff check; both screens take a backup code; test that a code works once |
| M2 | With the library's 24-hour rule off, a session of any age could add a first passkey, which the owner could neither see nor remove | A first factor needs a password sign-in from the last 10 minutes; the security screen lists passkeys and removes one after the 10-minute check |
| L1 | A forced new password came before the factor check, so a one-time password alone could reset a staff password | The factor check comes first, in the API and in the web app; test |
| L2 | An audit entry could claim a person did something without naming them | The audit entry type requires the person for user actions; the database check that both ways match comes with a Phase 1 migration |
| L3 | A sign-in at the same moment as another person's success could answer 500 | One statement creates, locks and returns the attempts row |
| L4 | Authenticator codes were limited to 3 per 10 seconds per IP, which a staff room on the college IP would trip | 200 per 15 minutes per IP; per-person locks do the protecting; "try again in a moment" on the screens |
| L5 | Test gaps: the healer guard missed changed expected values; the staff factor assertions were lost; no test of can() without a record | The guard refuses any removed line that is not a locator or wait; assertions restored; unit test |

**Third review: FAIL.** All seven second-round findings confirmed fixed. One new medium and six low problems, all fixed:

| # | Finding | Fix |
|---|---|---|
| N1 | A new staff member who took more than 10 minutes could not finish the forced MFA set-up, and the forced screens had no sign-out | Every forced screen has Sign out; turning on the authenticator app (which asks for the password) no longer depends on the session's age; a stale session gets the "sign in again" message; test |
| N2 | Passkey-only staff with a forced new password had to pass the check twice | A password change keeps the check the session had passed, not as a recent one; test |
| N3 | A student could see a passkey someone else added but not remove it | Without the authenticator app, a password sign-in in the last 10 minutes may remove a passkey; test |
| N4 | Wrong messages when the sign-in code step was locked or had expired | Lock and expiry have their own messages; an expired attempt goes back to the password step |
| N5 | SECURITY.md said 5 wrong codes lock at sign-in; the library's default was 10 | The library is now set to 5 wrong codes, then 15 minutes |
| N6 | The healer guard could be fooled by locator words inside strings, and missed an added early return | Strings are removed before the test; locator words count only as calls; added returns are flagged; tests |
| N7 | Missing tests: backup code at the check, passkey list and removal | Integration tests for both, and a browser test of the passkey list and Remove |

**Fourth review: FAIL.** N1, N2, N3, N4, N5 and N7 confirmed fixed, N6 half. The N2 fix itself opened a medium problem, fixed with three lows:

| # | Finding | Fix |
|---|---|---|
| M1 | After a password change the new session counted as checked, so with the password and an old open staff session, someone could remove a passkey-only account's only factor and enrol their own | Reverted: a password change starts a session that has passed no check, so staff pass it again (N2 accepted as a rare second check). Removing a passkey on a password sign-in now also needs a session that never passed a check; test of the whole attack |
| L1 | The healer guard missed an added return behind an if | Any added return outside a string is flagged; test |
| L2 | Turning on the authenticator app from an old unfinished staff session allowed unthrottled password guesses | The exception is gone: an old session is told to sign in again, and the forced screen has Sign out |
| L3 | Nothing pinned the code lockout or the code-step messages | Integration test: 5 wrong codes at sign-in lock the account; unit test of the messages |

**Fifth review: PASS.** M1 and L1 to L3 confirmed fixed, and no new problem. The reviewer noted three follow-ups that are not problems: a test of the whole double-check flow after a forced new password, a direct test of the never-checked clause for passkey removal, and catching `testInfo.skip()` and `test.info().fixme()` in the healer guard. They land with Phase 1.

## Changes from the approved plan

| Change | Why | Where recorded |
|---|---|---|
| No Docker on the dev PC; PostgreSQL runs from a portable copy | Kishan asked; saves about 2 GB of memory on a shared PC | RUNBOOK section 2 |
| Better Auth 1.7.28, not 1.7.29 | 1.7.29 was under 7 days old; no security fix in it | ADR-0005 |
| Better Auth admin plugin not used | Our own code creates and blocks people; one less attack surface | ADR-0005 |
| No Workbox | Supply-chain trust check | ADR-0004 |
| Typed message catalogue instead of Paraglide JS | One language does not need a compiler step | DESIGN_SYSTEM section 10 |
| Owner and platform database roles bypass row-level security | `resolve_tenant()`, migrations and the CLI need every college | ADR-0002, DATA_MODEL section 3 |
| Claude merges its own pull requests once CI is green and the reviewer passes, and goes on to the next phase | Kishan, in this session on 4 Dec 2026: "Push, you merge" (answer to the merge question) and "You can merge your uh, everything. Why you need me to do that? I told you last time also." | CLAUDE.md, PLAN.md rule 5, RUNBOOK, `scripts/guard-push.ts` |
| Moved out of 0A: Mailpit and the email adapter (Phase 1), error tracking (Phase 0B), the storage client and its local S3 stand-in (Phase 5), the share-card measurement (Phase 7) | Each lands with the first feature that needs it; error tracking runs on the VM | PLAN.md |

## Decisions for Kishan

1. **Visual direction.** Mise, Pass or Glasshouse. Open `http://demo.localhost:5173/dev/ui` locally (or dev after Phase 0B) and try each on your phone.
2. **MFA for students.** ASVS Level 2 (V6.3.3) asks for MFA or a passkey for every user. The spec makes it mandatory for staff only. Options: keep it optional for students (today), or require a passkey for students after their first sign-in. My recommendation: require a passkey for students, with the principal able to exempt a student whose phone cannot make one.
3. **Phase 0B timing.** The cloud setup needs about an hour of your time (RUNBOOK section 4). Doing it next lets every later phase be tested on live dev.

## Not checked

- Nothing has run on the VM or behind Cloudflare: that is Phase 0B.
- WebKit (iPhone's engine) is not in the browser tests yet; it joins in CI on Linux in Phase 0B.
- Email does not exist yet, so password reset sends nothing (Phase 1).
- The Typst template is a measurement template; the three designed journals come in Phase 7.
- The ASVS checklist marks 60 requirements partly met and 52 planned; it is completed in Phase 13.
