# ADR-0005: Auth, MFA and passkeys

Status: Accepted (Kishan, 3 Dec 2026)

## Context

Fixed requirements: email and password with Argon2id and a breached-password check, passkey offered to every user, MFA mandatory for principal, professors and super-admin, no public sign-up, forced password change at first sign-in, server-side sessions in host-only cookies, session list and sign-out everywhere, rate limits with progressive delays. Target: ASVS 5.0 Level 2. No human reviews the auth code.

## Decision

Use **Better Auth 1.7.28**, pinned to the exact version, behind our own interface in `packages/auth`. (1.7.29 was under 7 days old on 4 Dec 2026 and its notes list no security fix.)

- Enabled plugins only: passkey, two-factor, Have I Been Pwned (captcha until 25 Dec 2026, see below). Nothing else.
- Amended 25 Dec 2026 (audit A28): the captcha plugin is no longer used. The library counts its per-address limits before any plugin runs, so requests without a token used them up for a whole campus. Turnstile is checked in `packages/auth/src/front-door.ts`, in front of the library, the same way (Cloudflare's siteverify, the college's host, test keys only outside prod), and code requests reach the library only with a session or sign-in cookie it signed.
- Amended 4 Dec 2026: the admin plugin is not used. Creating and blocking people is our own code on the same tables (insert the user and its credential row; block = status plus deleting the sessions). The plugin would add its own role field next to our roles and one more surface with a history of advisories.
- Passwords are hashed with Argon2id through a custom hasher (`@node-rs/argon2`).
- Sessions are rows in PostgreSQL. The cookie is `__Host-` prefixed, HttpOnly, Secure and SameSite, set for the host only.
- Auth tables are renamed with an `auth_` prefix and carry `tenant_id` with row-level security. The library runs on the tenant-aware pool (ADR-0002).
- Built on top by us: sign-up off, forced first password, forced MFA enrolment for staff, passkey re-check before sensitive staff actions, per-role session lifetimes, tenant match on every request.
- The passkey relying-party id is the exact host of the college, such as `praxis-kle.kodspot.app` (ADR-0023 amendment, 9 Dec 2026).
- Every auth rule in `docs/SECURITY.md` has its own test.

## Alternatives considered

- **Hand-built on SimpleWebAuthn and small primitives.** Full control, but auth written by AI with no human reviewer is the riskier path.
- **Keycloak, Zitadel, Ory.** A second service and several hundred MB of RAM on a 4 GB VM.
- **Clerk, Auth0, WorkOS.** Paid, and user data leaves India.

## Consequences

- **Better Auth has an active security record.** It fixed 12 advisories on 3 Nov 2026, one about passkey origin and user-verification checks, after an earlier batch in June. So: exact pin, automated security-update PRs, read its security notes before every upgrade, and never enable a plugin we do not use.
- The wrapper keeps the library replaceable. Nothing outside `packages/auth` imports it.
- Passkeys are tied to the host name. Moving to another domain needs Related Origin Requests (Chrome and Safari, not Firefox) or re-enrolment. Password with MFA keeps working. Choose the long-term domain before go-live if possible.
- Argon2 uses 19 MiB per hash. It stays on the default four-thread pool so a class signing in together cannot exhaust memory.
- Phase 0 exit test: the same email in two tenants signs in to the right one only.
