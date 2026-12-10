# ADR-0014: Background jobs on Postgres

Status: Accepted (Kishan, 3 Dec 2026)

## Context

Kishan's default was Redis or Valkey with BullMQ. The VM has 4 GB and runs dev and prod together, so every extra service is paid for twice. The jobs are: image processing, PDF and share rendering, email, push fan-out, retention, backup checks and scheduled tasks. Volume at launch is low: about 100 students.

## Decision

Use **pg-boss 12.40** on the same PostgreSQL. No Redis or Valkey at launch.

- Queues: `media.process`, `pdf.render`, `share.render`, `email.send`, `push.send`, `retention.run`, `import.run`, plus scheduled tasks through pg-boss's cron support.
- pg-boss keeps its own `pgboss` schema. The worker connects with the app role.
- Job payloads carry ids only, never personal data. A job sets its tenant with `runWithTenant()` before touching tenant tables (ADR-0002).
- Amended in Phase 13 (5 Dec 2026): a password-reset email job also carries its token, sealed with AES-256-GCM under `DATA_ENCRYPTION_KEY` and bound to its email id. The database keeps only the token's hash, so the worker cannot read the token from a table, and the API does not send mail. Neither the database nor the queue alone yields a usable token, and the token dies after 1 hour.
- Rate limits are counted in the API process, which is correct while there is one API instance: the API's own limiter, and for the auth library's per-address limits `packages/auth/src/rate-window.ts` (amended 10 Dec 2026; the per-account sign-in guard counts in the database). Cloudflare adds one edge rule on the auth paths.
- There is no shared cache. Anything hot uses a small in-process cache.

## Alternatives considered

- **Valkey with BullMQ 6.7.** Richer features (flows, priorities, per-queue rate limits), but two more containers, about 100 to 150 MB of RAM, and another service to back up and monitor.
- **BullMQ's Postgres backend.** New in 2026 and unproven.
- **Running jobs inside the API process.** A PDF or image spike could take the API down.

## Consequences

- Jobs are covered by the database backup and restored with it.
- Queue tables add write load to PostgreSQL. This is negligible at launch volume.
- **Add Valkey when** a second API instance exists (in-process rate limits stop being correct) or the queue sustains more than about 50 jobs a second.
- The worker is a separate container from the same image, so a rendering spike cannot starve the API.
- pg-boss reaches the database through the tenant-aware pool (`fromKysely`), and its upkeep sends several statements in one query. The pool hands out clients that return the rows of every statement, and drops a connection a failed one left inside its transaction (10 Dec 2026, found by the VM's health check). `packages/db/test/queue.int.test.ts` runs the upkeep and `pool.int.test.ts` both rules: run them on every pg-boss or Kysely upgrade.
