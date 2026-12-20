# Architecture

How the system is put together and why it runs where it runs. Reasons for each choice are in `docs/adr/`. Last updated 3 Dec 2026.

## 1. Overview

One Docker image holds the Fastify API and the built React PWA and serves both from the same origin. A second container from the same image runs background jobs. PostgreSQL holds all data and the job queue. Cloudflare sits in front through a Tunnel, so the VM has no open inbound port. Dev and prod run side by side on one small VM as two fully separate Compose projects.

```mermaid
flowchart TB
  subgraph users["Users"]
    stu["Student: phone PWA"]
    prof["Professor: phone or laptop"]
    prin["Principal: laptop or phone"]
  end

  subgraph cf["Cloudflare"]
    edge["DNS, CDN, WAF, Turnstile"]
    access["Access login: dev only"]
    tunnel["Tunnel"]
  end

  subgraph vm["EC2 t4g.medium, Mumbai, zero inbound rules"]
    subgraph prod["Compose project: praxis-prod"]
      cfd_p["cloudflared"]
      app_p["app: Fastify API + web build"]
      wrk_p["worker: jobs, sharp, Typst"]
      pg_p[("PostgreSQL 18 + pgBackRest")]
    end
    subgraph dev["Compose project: praxis-dev, capped"]
      cfd_d["cloudflared"]
      app_d["app"]
      wrk_d["worker"]
      pg_d[("PostgreSQL 18")]
      mail_d["Mailpit"]
    end
    bugs["Bugsink error tracker"]
  end

  s3[("S3 Mumbai: files and backups")]
  ses["Amazon SES Mumbai: other AWS account"]
  ai["Anthropic API"]
  push["Browser push services"]
  gh["GitHub Actions + GHCR"]

  stu --> edge
  prof --> edge
  prin --> edge
  edge --> tunnel
  access --> tunnel
  tunnel --> cfd_p --> app_p
  tunnel --> cfd_d --> app_d
  app_p --> pg_p
  wrk_p --> pg_p
  app_d --> pg_d
  wrk_d --> pg_d
  app_p --> s3
  wrk_p --> s3
  pg_p -- "backups, WAL" --> s3
  wrk_p --> ses
  wrk_d --> mail_d
  app_p --> ai
  wrk_p --> push
  app_p --> bugs
  gh -- "deploy over AWS SSM" --> vm
```

## 2. Components

| Component | Does | Technology |
|---|---|---|
| Web app | Installable PWA: screens, offline outbox, camera, QR scanner | React 19.3, Vite 8.4, TanStack Router and Query, Dexie, Workbox |
| App container | Serves the API and the web build; fills branding per host | Node 26, Fastify 5.12, Zod 4.6, Kysely 0.29 |
| Worker container | Image processing, PDF and share rendering, email, push, retention, scheduled tasks | pg-boss 12.40, sharp 0.35, Typst 0.15.1 |
| Database | All data, the job queue, row-level security | PostgreSQL 18 |
| Edge | TLS, CDN, WAF, bot check, dev login, tunnel | Cloudflare |
| File store | Dish photos, share images, logos, PDFs, selfies, parent-letter scans, data exports | S3 `ap-south-1` |
| Backup store | Database backups, WAL, log archives | S3 `ap-south-1`, separate bucket and key |
| Email | Invites, resets, notices | Amazon SES Mumbai through SMTP |
| AI | "Improve my method" | Claude Haiku 5.5 |
| Error tracker | Errors from both stacks | Bugsink, self-hosted |

## 3. Repository layout

```
apps/web/                  React PWA
apps/api/                  Fastify API, serves the web build, admin CLI
apps/worker/               pg-boss workers
packages/shared/           Zod contracts, permission and status constants, platform rules, env schema
packages/db/               SQL migrations, schema.sql, generated types, tenant-aware pool, seed factories
packages/ui/               design tokens and components
packages/auth/             Better Auth configuration behind our own interface
packages/render-templates/ Typst templates for PDFs and share cards
infra/                     Compose files, cloudflared, backup, VM scripts
e2e/                       Playwright
load/                      k6
docs/                      this folder
```

Code is organised by module inside `apps/api/src/modules/<name>` and `apps/web/src/modules/<name>`. See ADR-0003.

## 4. How a request is handled

1. Cloudflare terminates TLS, applies WAF rules and forwards through the Tunnel.
2. The app resolves the tenant from the host name and stores it in the request context.
3. The session cookie is checked. The session's tenant must equal the host's tenant.
4. The route's contract (Zod) validates params, query and body.
5. The route's declared permission is checked with `can(user, action, resource)`. A route without a declared permission cannot be registered.
6. The handler runs queries through the tenant-aware pool. Every connection checkout sets `app.tenant_id`, and row-level security does the rest.
7. Changes to marks, attendance, permissions, catalogue or admin data write an audit entry in the same transaction.
8. Slow work (images, PDFs, email, push) is queued as a job. Job payloads carry ids only; a reset email's job also carries its token, sealed (ADR-0014).

## 5. Environments

| | Local | Dev | Prod |
|---|---|---|---|
| Host | `*.localhost` | `praxis-dev.kodspot.app`, `praxis-dev-b.kodspot.app` | `praxis-kle.kodspot.app` (the college), `praxis-demo.kodspot.app` (demo), `praxis-admin.kodspot.app` (super-admin) |
| Runs on | Your PC: PostgreSQL from the project folder, no Docker | The VM, project `praxis-dev` | The VM, project `praxis-prod` |
| Data | Synthetic | Synthetic only | Real |
| Access | Open | Cloudflare Access login | Public; `praxis-admin` behind Cloudflare Access (Kishan only) |
| Email | Mailpit | Mailpit | SES |
| Storage | An in-memory stand-in in tests | Dev buckets on S3 Mumbai | Prod buckets on S3 Mumbai |
| Turnstile | Dummy keys | Dummy keys | Real keys |
| Limits | None | CPU and memory caps | Higher limits |
| Deploy | `pnpm dev` | Automatic on merge to `main` | Manual, from a `v*` tag |

Dev and prod share nothing: separate networks, databases, credentials, buckets, tunnels and env files.

## 6. Capacity on the 4 GB VM

| Component (MB) | Prod typical (limit) | Dev cap |
|---|---|---|
| App | 300 (512) | 256 |
| Worker | 300 (768) | 384 |
| PostgreSQL | 600 (1024) | 320 |
| cloudflared | 50 | 50 |
| Mailpit | none | 30 |

Add about 200 for Bugsink and 400 for the OS and Docker. Typical use is about 2.9 GB. The VM has 2 GB of swap and dev has a CPU cap, so dev can never starve prod.

## 7. Deploy flow

1. A pull request runs static checks, unit tests and integration tests.
2. CI builds one arm64 image on GitHub's arm runner, starts and scans it, and on a push to `main` pushes it to GHCR; when that run passes, the image is deployed by the digest in the run's artifact.
3. GitHub Actions assumes an AWS role through OIDC and sends one SSM document, which deploys that digest to dev (migrate, restart, wait for health) and records the commit as released.
4. Not yet: the full Playwright suite against live dev after each deploy.
5. Prod is started by hand on a `v*` tag with a typed confirmation and Kishan's approval: backup, migrate, deploy the digest dev ran.

Rollback is deploying an earlier tag: its image is pulled again from GHCR by digest. Migrations are written to be backward compatible for one release.

## 8. Scale path

1. Stop the dev stack outside work sessions.
2. Move dev to its own `t4g.small` (about $8 a month).
3. Move to `t4g.large` with 8 GB (about $33 a month).
4. Put PostgreSQL on its own VM.
5. Add a second app VM as another replica of the same Tunnel, which shares load at no cost. This step also needs Valkey for shared rate limits (ADR-0014).

Split dev from prod when any of these happens: prod memory above 75% for a week, any out-of-memory kill, lab-hour p95 latency above 800 ms, or a second college signing.

## 9. Cloud-neutral by design

| Need | Standard used | AWS-specific part |
|---|---|---|
| Compute | Docker Compose on any Linux VM | None |
| Database | PostgreSQL | None |
| Files | S3 API | None; any S3-compatible store works |
| Email | SMTP | None |
| Config | Environment variables | None |
| Deploy trigger | A shell script on the VM | The SSM command and OIDC role that call it |
| Snapshots, shell access | | EBS snapshots, SSM Session Manager |

Moving cloud means a new VM, restoring the database, pointing the Tunnel at it and replacing the deploy trigger.

## 10. Configuration and secrets

- All configuration comes from environment variables, validated at start-up by a Zod schema. A bad or missing value stops the app.
- `.env.example` lists every variable with comments and no values.
- Real values live only in root-readable env files on the VM and in your password manager. They are never in the repo, logs or chat.
- The domain is a config value, so the product can move to its own domain later.
