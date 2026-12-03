# ADR-0013: Storage split and data residency

Status: Superseded by ADR-0017 (Kishan, 3 Dec 2026)

## Context

Two fixed requirements conflicted: "all images, PDFs and backups on Cloudflare R2" and "data stored in India". R2 has no India region. It accepts a location hint (`apac`) and offers jurisdictions for the EU, the US and FedRAMP only, so Cloudflare does not promise the country. Separately, CERT-In requires logs to be kept in India. Kishan chose to split by sensitivity.

## Decision

Two named stores behind one S3 client.

| Store | Where | Holds |
|---|---|---|
| `sensitive` | S3 `ap-south-1` (Mumbai), company AWS account | Database backups and WAL, PDF exports, selfies, parent-letter scans, data-export bundles, log archives |
| `media` | Cloudflare R2, `apac` hint | Dish photos and their sizes, share images, college logos and icons |

- `media.kind` decides the store. Code never chooses a bucket directly.
- Both stores are private, with per-tenant prefixes, separate buckets and credentials for dev and prod, and lifecycle rules (objects under `incoming/` expire in 2 days).
- Files are served by a 5-minute signed URL issued after an authorisation check.
- Local and CI use an S3 emulator in Docker: Garage or RustFS, chosen at scaffold by a presigned-upload and CORS test. MinIO's community edition was discontinued.

The privacy notice says: the database, PDFs, backups, selfies, parent-letter scans and logs are in India; dish photos and share images are stored with Cloudflare in the Asia-Pacific region and the country is not guaranteed.

## Alternatives considered

- **Everything on S3 Mumbai.** Keeps "all data in India" strictly true, for about $1 to $3 a month more. Not chosen.
- **Everything on R2.** Cheapest and no download fees, but backups and PDFs with marks would sit outside a guaranteed country.
- **Cloudflare Images.** Paid per image and no India guarantee.

## Consequences

- Two sets of credentials and lifecycle rules to maintain.
- Dish photos are classed as personal data in the inventory, and they are the part stored outside a guaranteed country. The lawyer is asked to confirm the wording (`docs/PRIVACY.md` section 11).
- S3 downloads beyond AWS's free 100 GB a month are charged. PDFs and backups are far below that.
- Moving a kind between stores is a config change plus a copy job.
- Offered and not yet accepted: a second encrypted backup copy in the other AWS account, in Hyderabad, to survive an account lockout.
