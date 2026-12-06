# KodSpot Praxis

White-label PWA that replaces the paper Food Production Journal Sheet for a hotel-management college. Multi-tenant from the first migration: tenant = one college. Owner: Kishan (KodSpot). AI writes, reviews and tests the code. Kishan reviews and approves.

**Status:** Phases 0A and 1 are done (`docs/qa/phase-0a.md`, `docs/qa/phase-1.md`). Phase 0B (cloud) waits for Kishan. Phases 2 to 4 are done (`docs/qa/phase-2.md` to `phase-4.md`). Phase 5 (writing, photos, submit, offline) is done (`docs/qa/phase-5.md`). Phase 6 (review and marking) is done (`docs/qa/phase-6.md`). Phase 7 (the PDF journal) is done (`docs/qa/phase-7.md`); Kishan checks a printed copy of each design. Phase 8 (attendance) is done (`docs/qa/phase-8.md`). Phase 9 (announcements and push) is done (`docs/qa/phase-9.md`); a real push on Android and iOS waits for Phase 0B. Phase 10 (social sharing) is done (`docs/qa/phase-10.md`); real shares from phones wait for Phase 0B. Phase 11 (showcase) is done (`docs/qa/phase-11.md`). Phase 12 (block and delete) is done (`docs/qa/phase-12.md`); the erasure hold (365 days) waits for the lawyer. Phase 13 (hardening) is in progress, in slices (`docs/qa/phase-13.md`): 13a, password reset by email and the change notices, is done; 13b, no list cut off without a word, is done; 13c, rights requests, is done; 13d, the access bundle, is done; 13e, the audit view and the nightly chain check, passed review and waits for CI (GitHub refuses jobs over billing, with Kishan); 13f, retention at course end, passed review and waits on top of it; 13g, the accessibility pass on every screen and state, passed review and waits on top of that; 13h, the performance budget as tests, passed review and waits on top of 13g; 13i, the ASVS Level 2 checklist item by item, passed review and waits on top of 13h; 13j, sign-in hardening, passed review and waits on top of 13i; 13k, the logs, passed review and waits on top of 13j.

## Hard rules

- Read docs/SPEC.md and docs/phases/PLAN.md before any task.
- Schema lives only in packages/db. Check docs/DATA_MODEL.md before adding any table, enum or column; extend existing concepts; update DATA_MODEL.md (with PII class) in the same change.
- Never edit a migration that has run; add a new one.
- Every tenant table has tenant_id and an RLS policy; every handler calls can(user, action, resource).
- UI uses packages/ui components and tokens only.
- Every screen has loading, empty, error, no-permission and offline states.
- No real personal data in seeds, tests, logs or screenshots.
- A phase is done only with evidence written to docs/qa/.
- Record significant decisions as ADRs.
- Never touch kodspot.in or kodspot.com DNS, or the other product's SES settings.
- Stop and ask Kishan before: adding a paid service, changing tier, hosting or auth, deleting data, touching prod.

## Working rules

- Never read, print or write env files or anything under `secrets/`. Scripts load them at run time.
- Never push to `main`. Never deploy to prod. One feature branch per phase, small commits, tests and docs in the same commits.
- Push the branch and open a pull request. Claude merges it once CI is green and the reviewer agent passes (Kishan, 4 Dec 2026).
- At the end of every phase, write the report and evidence to docs/qa/, merge, and go on to the next phase. Stop only for what needs Kishan: cloud accounts, paid services, prod, legal.
- All database access goes through the tenant-aware pool in `packages/db`. Background jobs wrap work in `runWithTenant()`.
- A route needs a permission key or `public: true`, or it does not register.
- A bug fix starts with a failing test.
- The healer agent may change locators and waits only. Never weaken or delete an assertion.
- Playwright runs through the CLI. Its MCP server is only for the planner, generator and healer agents.
- Pin exact dependency versions. Read Better Auth's security notes before upgrading it.
- Never send personal data to the AI provider.
- List contradictions and better options for Kishan. Never change direction silently.

## Commands

| Task | Command |
|---|---|
| Install | `pnpm install` |
| Create the local secrets file | `pnpm setup:local` |
| Local PostgreSQL 18, no Docker needed | `pnpm stack:up`, `pnpm stack:down` |
| Run everything locally (API and web; open http://demo.localhost:5173) | `pnpm dev` |
| Build the web app | `pnpm build` |
| Type-check | `pnpm typecheck` |
| Lint, format | `pnpm lint`, `pnpm format` |
| Unit tests | `pnpm test` |
| Integration tests | `pnpm test:int` |
| End-to-end, local | `pnpm e2e` |
| End-to-end, live dev | `pnpm e2e:dev` |
| Every layer | `pnpm test:all` (or `/test-all`) |
| Find-and-fix loop | `/fix-loop` |
| New migration | `pnpm db:new <name>` |
| Migrate (also dumps schema.sql, syncs permissions, regenerates types) | `pnpm db:migrate` |
| Roll back the last migration locally | `pnpm db:rollback` |
| Seed two synthetic colleges, locally only (sign-ins in .local/seed-accounts.txt) | `pnpm db:seed` |
| Super-admin CLI | `pnpm admin <command>` |

## Repo map

```
apps/web                   React PWA
apps/api                   Fastify API, serves the web build, admin CLI
apps/worker                background jobs
packages/shared            Zod contracts, permission and status constants, env schema
packages/db                SQL migrations, schema.sql, types, tenant-aware pool, seed factories
packages/ui                tokens and components
packages/auth              Better Auth behind our interface
packages/render-templates  Typst templates (PDF, share cards)
infra                      Compose files, backup, VM scripts
e2e, load                  Playwright, k6
```

## Where to look

| Question | File |
|---|---|
| What must it do? | docs/SPEC.md |
| What is being built now? | docs/phases/PLAN.md |
| What is stored and why? | docs/DATA_MODEL.md |
| How is it put together? | docs/ARCHITECTURE.md |
| Security rules, threat model | docs/SECURITY.md |
| Privacy, retention, open legal points | docs/PRIVACY.md |
| Look, motion, components | docs/DESIGN_SYSTEM.md |
| How it is tested | docs/TEST_PLAN.md |
| Setup, deploy, backup | docs/RUNBOOK.md |
| Something went wrong | docs/INCIDENT_RUNBOOK.md |
| Why a choice was made | docs/adr/ |

## Stack in one line

Node 26, pnpm 12, TypeScript 7 strict, React 19.3 + Vite 8, Tailwind 4 + shadcn/ui on Base UI, Fastify 5, PostgreSQL 18 with RLS, Kysely + dbmate, pg-boss, Better Auth, Typst, Vitest, Playwright. Details: docs/adr/0001-stack-per-layer.md.

## Gotchas

- The project path contains a space. Quote paths in every script and command.
- The dev machine is Windows 11. Repo scripts are Node/TypeScript, not bash.
- TypeScript 7.0 has no programmatic API. Do not add typescript-eslint, ts-morph or typedoc before 7.1.
- Tenant context is a session setting set at connection checkout. No tenant in context means no rows. No PgBouncer in transaction mode.
- `tenant_id` defaults from that setting. Never pass it by hand. Never use the platform role in request code.
- Auth tables are prefixed `auth_`. The lab-session table is `activity_sessions`.
- Server time is the only trusted clock. Late offline work is flagged for the professor, not refused.
- Dev is behind Cloudflare Access. Tests keep the Access cookie; service workers do not send custom headers.
- Turnstile dummy keys and the test API are for local and dev. The app refuses to start with them when `APP_ENV=prod`.
- Visual baselines come only from the Linux Playwright image.
- iOS: no Background Sync, push only after Add to Home Screen, no built-in QR detector.
- Typst templates receive JPEG only.
- Instagram allows 5 hashtags. Platform rules are data in packages/shared.
- Passkeys are bound to the host name.
- All files live in S3 Mumbai (ADR-0017). `media.kind` decides the key prefix and lifecycle; code never builds a key by hand.
- Restore drills use a throwaway stack. Real data never enters dev.
- One legal point is open: how long data is held after account deletion (docs/PRIVACY.md section 7).
