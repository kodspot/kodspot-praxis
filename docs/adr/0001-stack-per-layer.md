# ADR-0001: Stack per layer

Status: Accepted (Kishan, 3 Dec 2026)

## Context

One engineer owns the product and AI writes, reviews and tests all code. The stack must be mainstream, strictly typed and fast to check, because automated checks are the safety net. It must run on a 4 GB ARM VM and stay cloud-neutral. Versions were read from the npm registry on 3 Dec 2026.

## Decision

| Layer | Pick | Version on 3 Dec 2026 |
|---|---|---|
| Runtime | Node LTS | 26 |
| Packages | pnpm workspaces, no build orchestrator | 12.25 |
| Language | TypeScript, strict, native compiler | 7.0.2 |
| Lint | Oxlint with oxlint-tsgolint (type-aware) | 1.96 / 7.0 |
| Format | Prettier | 3.10 |
| Web | React single-page PWA on Vite | 19.3.1 / 8.4.1 |
| Routing and data | TanStack Router and TanStack Query | 1.170 / 5.108 |
| Forms and validation | React Hook Form and Zod | 7.92 / 4.6.7 |
| PWA | vite-plugin-pwa with Workbox | 2.0 / 7.4 |
| UI | Tailwind with shadcn/ui on Base UI, copied into `packages/ui` | 4.3.5 / 4.23 / 1.9 |
| Motion | React `<ViewTransition>` and Motion | 19.3 / 14.14 |
| API | Fastify with Zod contracts and generated OpenAPI | 5.12.8 |
| Database | PostgreSQL | 18 |
| Queries | Kysely over node-postgres (ADR-0015) | 0.29.9 / 8.23 |
| Jobs | pg-boss (ADR-0014) | 12.40 |
| Auth | Better Auth (ADR-0005) | 1.7.28 |
| Images | sharp | 0.35.6 |
| PDF and share images | Typst (ADR-0006) | 0.15.1 |
| Unit and integration tests | Vitest | 5.1 |
| End-to-end tests | Playwright | 1.65 |

Exact versions are pinned when the repo is scaffolded and recorded in the lockfile. A release must be at least 7 days old before it is installed (pnpm `minimumReleaseAge`), so some pins sit one patch behind the versions above; the lockfile is the record. The API and the web build ship in one image on one origin.

## Alternatives considered

- **TypeScript 6 with typescript-eslint.** Slower checks. Kept as the fallback, because TypeScript 7.0 has no programmatic API until 7.1 and some tools need one.
- **Next.js or TanStack Start.** Server rendering adds a runtime and cache rules for an app that lives behind login.
- **shadcn/ui on Radix.** Still supported, but shadcn's default moved to Base UI in July 2026.
- **tRPC.** No OpenAPI file for security scanning.
- **PostgreSQL 19.** Released on 19 Nov 2026. Adopt after 19.2.
- **Turborepo.** Not needed for this number of packages.

## Consequences

- Do not add tools that need the TypeScript programmatic API (typescript-eslint, ts-morph, typedoc) before 7.1.
- Node 26's LTS status and each version are re-checked at scaffold.
- Revisit Turborepo if CI passes about 10 minutes.
