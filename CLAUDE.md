# KodSpot Praxis

White-label PWA that replaces the paper Food Production Journal Sheet for a hotel-management college. Multi-tenant from the first migration: tenant = one college. Owner: Kishan (KodSpot). AI writes, reviews and tests the code. Kishan reviews and approves.

**Status:** Phases 0A and 1 are done (`docs/qa/phase-0a.md`, `docs/qa/phase-1.md`). Phase 0B (cloud) is built and running (`docs/qa/phase-0b.md`): dev and prod on the VM at `kodspot.app` (ADR-0023), released through the pipeline, with alerts, backups, a restore drill on prod, and the two-college isolation check passed on live dev. Open: the full browser suite against live dev (its test key is only on the VM), the invite email at Outlook, Yahoo and a college address (Kishan's came to the inbox), and one real bounce seen end to end. Phase 0C (`docs/qa/phase-0c.md`) holds the fixes after the first release and the themes (ADR-0024). Phase 14 (launch) waits for the college's written word on the legal documents, its details, a pilot with one batch, and Kishan's word that a push arrives on a real phone. Phases 2 to 4 are done (`docs/qa/phase-2.md` to `phase-4.md`). Phase 5 (writing, photos, submit, offline) is done (`docs/qa/phase-5.md`). Phase 6 (review and marking) is done (`docs/qa/phase-6.md`). Phase 7 (the PDF journal) is done (`docs/qa/phase-7.md`); Kishan checks a printed copy of each design. Phase 8 (attendance) is done (`docs/qa/phase-8.md`). Phase 9 (announcements and push) is done (`docs/qa/phase-9.md`); a real push on Android and iOS waits for Kishan's phone check. Phase 10 (social sharing) is done (`docs/qa/phase-10.md`); real shares from phones wait for Kishan's phone check. Phase 11 (showcase) is done (`docs/qa/phase-11.md`). Phase 12 (block and delete) is done (`docs/qa/phase-12.md`); the erasure hold is 365 days (Kishan, 10 Dec 2026). Phase 13 (hardening) is done except the legal documents, which are with the college (`docs/qa/phase-13.md`, slices 13a to 13q, with the whole-project review passed and its findings fixed). Phase 15 (practicals by course, picking, recipes, costing; approved 14 Dec 2026) is done, slices 15a to 15k (`docs/qa/phase-15.md`), and on prod as v0.2.0 (Kishan, 14 Dec 2026), the demo college with its demo photos. Phase 16 (lab posters, activities, compact catalogue, demo refresh; `docs/qa/phase-16.md`) is done and on prod as v0.3.0 (Kishan approved, 14 Dec 2026); the demo college was refreshed the same day. Phase 17 (setting up made plain, from Kishan's walk-through of 15 Dec 2026) is done and on prod as v0.4.0 (Kishan approved, 15 Dec 2026), slices 17a to 17e (`docs/qa/phase-17.md`): plain error words, academic corrections, a courses editor, blank URN and date of birth with the age asked once, the parent-letter rule for minors as a college setting off by default (ADR-0029), phone-change requests, URNs wherever staff see a student, and a getting-started guide. Phase 18 (the college's name, logo and app icons, set by the principal; ADR-0030) is done and on prod as v0.5.0 (Kishan approved, 16 Dec 2026; `docs/qa/phase-18.md`); a setup guide for the principal and professors is in `docs/guides/setup-guide/`. After Phase 18: the staff dashboard with dish photos went to prod as v0.6.0 and a second principal (`--another`) as v0.7.0 (both 16 Dec 2026); the real college, KLE, is on prod. Phase 20 (a release path that does not stop, from the reliability review of 21 Dec 2026; `docs/qa/phase-20.md`): the servers apply migrations with our own runner, so no Go program is in the image (ADR-0015 amendment); tests pass at any hour; a new flaw alerts and does not stop an unrelated release (ADR-0031); an API that does not start is replaced by the version before. The image is built once and deployed by the digest in the CI run's artifact (ADR-0016 amendment). A failed start and a rollback were drilled on dev. Phase 21 (Stores, approved by Kishan 21 Dec 2026; `docs/qa/phase-21.md`) is done and on prod as v0.8.0 (Kishan approved, 22 Dec 2026), slices 21a to 21e: teams when picking a dish, stores and the Stores Manager role, the register, what practicals used, minimums, the coming practicals' estimate and a sheet's starting price. Stores is off until a principal turns it on. After launch: transfers between stores, the principal's cost comparison. Phase 23 (Functions, approved by Kishan 24 Dec 2026; ADR-0032, `docs/qa/phase-23.md`): the lunches and parties the college caters, a module of its own, off until a principal turns it on. Built, slices 23a to 23e (PRs #113 to #116): the Chef role, the prospectus form and the principal's permission; the team with duties and what a chef or student reads; issued versions and the printed prospectus; completing a function person by person and each person's record of functions; the register, the report of who did what, and the stores' view of functions to come. On prod as v0.9.1 (24 Dec 2026). Phase 24 (a function's menu and the stores, from Kishan's check of v0.9.1; `docs/qa/phase-24.md`, PR #119): the menu is built from the Catalogue course by course, a line may be for some of the guests, the stores see what each function needs against their stock, give it out and take back what is unused, and the function and the register show what that cost. On prod as v0.10.0 (24 Dec 2026). The whole-project audit of 24 Dec 2026 (104 items): Batch 1 is on prod as v0.10.1 (`docs/qa/audit-batch-1.md`); the rest (`docs/qa/audit-remediation.md`, PR #122) is on prod as v0.11.0 (Kishan approved, 28 Dec 2026), checked there the same day. Phase 25 (functions made easy to write, from Kishan's walk-through of 28 Dec 2026; `docs/qa/phase-25.md`): themed date and time pickers everywhere, suggestions from the college's own functions, returning customers, a menu that reads as one, copying for another customer; on prod as v0.12.0 (28 Dec 2026). Phase 26 (`docs/qa/phase-26.md`): Functions is called "Banquet orders" in the app (the code, tables and address keep "function"), the principal resets a lost second step, and records are erased after a second round of warnings even when no email arrives; on prod as v0.13.0, and v0.13.1 (the page no longer jumps at each save), both 28 Dec 2026 (Kishan approved). `main` is protected by a ruleset (ADR-0016). Open with the college: how long a customer's contact is kept (PRIVACY.md question 17). Open: phone alerts, a worker health check. No prod release in lab hours or late at night (RUNBOOK section 6). Kishan, 10 Dec 2026: the college's principal looks after the legal documents. CI runs again (the repository is public until launch, so GitHub Actions is free).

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
| Privacy, retention, legal questions for the college | docs/PRIVACY.md |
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
- After a deletion: 15 days' grace, then 365 days in the locked archive, then erased (docs/PRIVACY.md section 7). Decided by Kishan, 10 Dec 2026.
