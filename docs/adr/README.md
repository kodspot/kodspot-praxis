# Architecture decision records

One file per significant decision. A decision is changed by adding a new ADR that supersedes the old one, never by rewriting history.

| No. | Decision |
|---|---|
| [0001](0001-stack-per-layer.md) | Stack per layer |
| [0002](0002-multi-tenancy-and-rls.md) | Multi-tenancy and row-level security |
| [0003](0003-modular-architecture.md) | Modular architecture and permissions as data |
| [0004](0004-offline-sync.md) | Offline sync and conflict rules |
| [0005](0005-auth-and-passkeys.md) | Auth, MFA and passkeys |
| [0006](0006-pdf-and-share-engine.md) | PDF and share-image engine |
| [0007](0007-ai-and-grammar.md) | AI and grammar help with a budget cap |
| [0008](0008-attendance-qr.md) | Attendance QR design |
| [0009](0009-single-vm-dev-and-prod.md) | Dev and prod on one VM |
| [0010](0010-white-label-branding.md) | White-label branding and tenant domains |
| [0011](0011-domain-and-email.md) | Domain and email sending |
| [0012](0012-childrens-data.md) | Children's data |
| [0013](0013-storage-split.md) | Storage split and data residency (superseded by 0017) |
| [0014](0014-jobs-on-postgres.md) | Background jobs on Postgres |
| [0015](0015-sql-first-schema.md) | SQL-first schema |
| [0016](0016-deploy-and-prod-gate.md) | Deploy pipeline and the prod approval gate |
| [0017](0017-all-files-in-s3-mumbai.md) | All files in S3 Mumbai |
| [0018](0018-marking-confirmation.md) | Confirming it is the professor, once per marking run |
| [0019](0019-web-push.md) | Web push for announcements |
| [0020](0020-share-cards-on-request.md) | Share cards made on request, not kept |
| [0021](0021-erasure-and-locked-archive.md) | Erasure, the tombstone and the locked archive |
| [0022](0022-performance-budgets-in-playwright.md) | The performance budgets are Playwright tests, and the server sends compressed files |
| [0023](0023-product-domain-kodspot-app.md) | The product domain is kodspot.app, with its own SES identity and email forwarding |
| [0024](0024-themes-per-device.md) | Themes a person chooses for their own device |
| [0025](0025-costing.md) | Costing a practical sheet: paise, one shared function, rates copied onto each line, no formula |
| [0026](0026-lab-screen-sign-in.md) | A lab's own screen, signed in by a one-time pairing code: shows the lab's code and counts, opens nothing else |
| [0027](0027-lab-attendance-poster.md) | A lab's printed attendance poster: one QR code per lab, printed once; the server finds the student's practical in that lab now |
| [0028](0028-practical-activities.md) | Practical activities beside dishes: a catalogue item is a dish or an activity; an activity's record has materials and a procedure, never costed |
| [0033](0033-practical-usage-after-the-fact.md) | What the practicals used, when something changes after the fact: a count's share, cancelled and moved practicals, erased teams, archived stores, weights counted in rounds |

## Template

```markdown
# ADR-NNNN: Title

Status: Proposed | Accepted (who, date) | Superseded by ADR-NNNN

## Context
What forces the decision.

## Decision
What we do.

## Alternatives considered
What else was weighed and why not.

## Consequences
What this costs, what to watch, and what would make us revisit it.
```
