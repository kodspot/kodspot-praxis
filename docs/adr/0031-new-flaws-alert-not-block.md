# ADR-0031: A newly published flaw alerts; it does not stop an unrelated release

Status: Accepted (Kishan, 21 Dec 2026: "yes, you can go ahead, whichever is the best", on the recommendation of that day's reliability review)

## Context

CI's vulnerability scans (Trivy on the lockfile and on the image) read a list of known flaws that changes every day. A flaw published today in something already shipped failed every pull request and every push to `main`, whatever the change was. Dev deploys only after CI passes on `main`, and prod takes only what dev deployed, so on 16 Dec and from 18 to 21 Dec 2026 no fix of any kind could be released, although nothing in Praxis had changed. The lockfile scan also failed on flaws with no fixed version, and pnpm's 7-day rule can hold back a fix that exists.

Blocking a release does not remove such a flaw from prod: prod already runs it. It only stops other fixes, an urgent one included.

## Decision

- **The scans always run and always print what they find.**
- **They fail the run** on the nightly run (03:00 India time), which is how a new flaw is noticed, and on any pull request that changes what is shipped: a `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, any other lockfile Trivy reads, a `Dockerfile` (the app's or the database's), `infra/compose.yaml` (the Tunnel's image), `.dockerignore`, or `.trivyignore.yaml`. So a change that brings in a known flaw through those files is stopped. A vendored binary copied into the repository is not covered; the nightly run finds it.
- **Elsewhere they only report**: a pull request that touches none of those files, and a push to `main`.
- One script decides, `.github/scripts/scans-block.sh`, tested in `scripts/scans-block.test.ts`. If it cannot decide, the scan blocks.
- **A red nightly run is work with a deadline:** a critical finding within 2 days, a high one within 7 (`docs/RUNBOOK.md`, "A new security finding").
- Unchanged and always blocking: the secret scan, Semgrep, and Trivy's check of our own configuration files.

## Alternatives considered

- **Keep blocking everything, with a written exception each time.** About 40 minutes per flaw before anything can ship, and it failed in practice: the exception of 16 Dec named five CVEs and the sixth blocked `main` two days later.
- **Never block, only report.** A pull request could then add a dependency with a known flaw unnoticed.

## Consequences

- An urgent fix can be released while a new flaw in an untouched dependency is open.
- A flaw can sit in prod for up to the deadline. It did before too; now the wait is bounded by a rule, not by how long a release stays blocked.
- The nightly run must reach Kishan. Today its failure is an email from GitHub, and that email was missed for three nights in December 2026. An alert to his phone is **not built yet**: it is an open item of Phase 20 (`docs/qa/phase-20.md`), and until then the nightly result is read every morning.
