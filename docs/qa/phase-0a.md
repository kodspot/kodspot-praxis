# Phase 0A report: foundation on the PC

4 Dec 2026. Branch `phase-0a-foundation`, pull request #3. Synthetic data only.

## Result

The foundation runs end to end on the dev PC with no Docker and no cloud account: database with row-level security, auth with MFA and passkeys, the API, the web app with three visual directions, browser tests, CI, the Docker image and the measurements. One exit criterion needs Kishan: picking the visual direction.

| Exit criterion (PLAN.md) | Status | Evidence |
|---|---|---|
| `pnpm test:all` green on the local stack | Done | Summary below |
| Typst targets set from measurement, or ADR-0006 revisited | Done | ADR-0006 measurement section; CI job "Render and grammar measurements" |
| Visual direction picked | **Needs Kishan** | Open `/dev/ui` on your phone and press "Use this look on this device" |
| Reviewer PASS | See the reviewer section | |
| This file | Done | |

## Evidence

`pnpm test:all` on 4 Dec 2026:

```
PASS  Type-check
PASS  Lint
PASS  Format
PASS  Unit            21 tests
PASS  Integration     44 tests
PASS  Browser         29 tests (phone, laptop, offline)
```

CI on GitHub runs the same layers plus: security scans (gitleaks, Semgrep, Trivy on the source), the Docker image (build, start, `/healthz`, Trivy on the image, runs as the non-root user), and the measurements on an arm64 runner like the VM.

### What the tests prove

- **Tenant isolation:** every tenant table has `tenant_id`, forced row-level security and only the tenant policy (catalog test, shown to fail on a table without them); every reference between tenant tables includes `tenant_id`; 200 interleaved requests from two colleges on two connections never mix; a reference to another college's row is refused even for the platform role; the same email in two colleges signs in only at its own host; a college's session cookie is refused at another college's host (API test and browser test).
- **Migrations:** every migration runs up, all the way down and up again on every integration run; CI checks `schema.sql` and the generated types match the migrations.
- **Audit log:** concurrent writes chain into one unbroken sequence per college; a changed row is detected; updates and deletes are refused even for the platform role.
- **Auth:** right password works, wrong password and unknown email look the same; no public sign-up; delays from the third failure and a pause after five, for unknown emails too; blocked accounts refused after the password check and their sessions ended; forced new password ends other sessions; passwords under 12 characters refused; breach check sends only 5 hash characters; Turnstile checked against a local stand-in; staff idle and absolute session limits; staff must set up an authenticator app or passkey, then need it at sign-in (real TOTP codes); passkey options bound to the exact host with user verification required; passkey enrolment and passkey sign-in in Chromium with a virtual authenticator; once an account has a second factor, a password-only session cannot add, remove or swap factors.
- **Platform:** unknown hosts refused; state-changing requests from another origin or none refused; security headers present; a route without a permission cannot register; the authorisation matrix refuses every guarded route signed out and with another college's session; the dev-only test API needs its secret and does not exist in prod; the built web app is served with the college's name, hashed files cached, paths kept inside the build, unknown API paths answer 404.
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

## Changes from the approved plan

| Change | Why | Where recorded |
|---|---|---|
| No Docker on the dev PC; PostgreSQL runs from a portable copy | Kishan asked; saves about 2 GB of memory on a shared PC | RUNBOOK section 2 |
| Better Auth 1.7.28, not 1.7.29 | 1.7.29 was under 7 days old; no security fix in it | ADR-0005 |
| Better Auth admin plugin not used | Our own code creates and blocks people; one less attack surface | ADR-0005 |
| No Workbox | Supply-chain trust check | ADR-0004 |
| Typed message catalogue instead of Paraglide JS | One language does not need a compiler step | DESIGN_SYSTEM section 10 |
| Owner and platform database roles bypass row-level security | `resolve_tenant()`, migrations and the CLI need every college | ADR-0002, DATA_MODEL section 3 |
| Claude merges its own pull requests | Kishan, 4 Dec 2026 | CLAUDE.md |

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
