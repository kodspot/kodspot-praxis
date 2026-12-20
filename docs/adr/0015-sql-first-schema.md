# ADR-0015: SQL-first schema

Status: Accepted (Kishan, 3 Dec 2026)

## Context

The data model is the part Kishan cares about most. It must stay correct through rubrics, internal-assessment totals, more roles, more colleges, costing and new record types. Much of the schema is PostgreSQL-specific: row-level security policies, grants, composite foreign keys, check constraints, triggers. AI writes the migrations and a reviewer agent reads them.

## Decision

The database is the single schema source.

- **Migrations** are plain SQL files in `packages/db/migrations`, run by **dbmate 2.38**. Each file has an up part and a down part. A migration that has run is never edited.
- **`schema.sql`** is dumped after every migration and committed, so the whole current schema is readable in one file and shows up in diffs.
- **Queries** use **Kysely 0.29**, a typed SQL builder, over node-postgres.
- **Types** are generated from the real database by **kysely-codegen 0.20**. CI fails if the committed types differ from a fresh generation.
- `pnpm db:migrate` runs all three steps: migrate, dump, generate.

## Alternatives considered

- **Drizzle ORM.** Popular and pleasant. On 3 Dec 2026 its stable release was 0.45 while 1.0 sat at release-candidate after a long beta, so an upgrade is coming. Its TypeScript schema is a translation layer in front of the RLS and constraint SQL, and that layer has to be trusted.
- **Prisma.** 8.0 was in release-candidate. Row-level security needs workarounds.
- **Kysely's own migrator with TypeScript files.** Works, but SQL files are clearer to review and tool-independent.

## Consequences

- What the reviewer reads is what PostgreSQL runs. There is no generated SQL to second-guess.
- Types cannot drift from the database, because they come from it.
- Developers and AI need a running PostgreSQL to change the schema. Integration tests need one anyway.
- No object mapping. Relations are written as joins.
- If a down step is not safely possible, the migration carries a written rollback note instead.

## Amendment, 21 December 2026: the servers apply migrations without dbmate

dbmate is a Go program, and it sat in the app image because the deploy ran `dbmate up`. The image scan fails on any high finding with a fix, so each new flaw in Go stopped every release, although dbmate never used the weak code: on 16 Dec 2026 (five CVEs, an exception until 15 Jan 2027) and again from 18 Dec (CVE-2026-97050, which the exception did not name).

- **On the servers** the migrations are applied by `migrateUp` in `packages/db/src/migrate.ts`: the same SQL files, the same `schema_migrations` table, each file in its own transaction unless its first line says `transaction:false`. It takes an advisory lock, so two runs never overlap, and sets `lock_timeout` to 15 seconds, so a migration that cannot get its lock fails the deploy (the old app keeps running) instead of holding every request behind it.
- **On the PC and in CI** `pnpm db:migrate` and the integration tests use the same runner to go up. dbmate stays a development tool only, for `db:new`, `db:rollback` and the schema dump; it is no longer a dependency of the API, so it is not in the image.
- The exception in `.trivyignore.yaml` is gone. The file and the routine in `docs/RUNBOOK.md` stay for the next finding.
