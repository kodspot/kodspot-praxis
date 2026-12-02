# ADR-0014: Background jobs on Postgres

Status: Accepted (Kishan, 3 Dec 2026)

## Context

Kishan's default was Redis or Valkey with BullMQ. The VM has 4 GB and runs dev and prod together, so every extra service is paid for twice. The jobs are: image processing, PDF and share rendering, email, push fan-out, retention, backup checks and scheduled tasks. Volume at launch is low: about 100 students.

## Decision

Use **pg-boss 12.40** on the same PostgreSQL. No Redis or Valkey at launch.

- Queues: `media.process`, `pdf.render`, `share.render`, `email.send`, `push.send`, `retention.run`, `import.run`, plus scheduled tasks through pg-boss's cron support.
- pg-boss keeps its own `pgboss` schema. The worker connects with the app role.
- Job payloads carry ids only, never personal data. A job sets its tenant with `runWithTenant()` before touching tenant tables (ADR-0002).
- Rate limits use the auth library's database store and an in-process limiter, which is correct while there is one API instance. Cloudflare adds one edge rule on the auth paths.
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
