# ADR-0017: All files in S3 Mumbai

Status: Accepted (Kishan, 3 Dec 2026). Supersedes ADR-0013.

## Context

ADR-0013 put dish photos and share images on Cloudflare R2 and everything else in S3 Mumbai. R2 has no India region and does not promise the country. On the same day Kishan decided that no file may be stored outside India.

## Decision

One object store: Amazon S3 in `ap-south-1` (Mumbai), in the company AWS account.

| Bucket, one per environment | Holds | Key held by |
|---|---|---|
| Files | Dish photos and their sizes, share images, college logos and icons, PDF exports, selfies, parent-letter scans, data-export bundles | The app and worker |
| Backup | Database backups and WAL, monthly log archives | The Postgres container only |

- `media.kind` decides the key prefix and the lifecycle rule. Code never builds a bucket name or key by hand.
- Buckets are private, with per-tenant prefixes. Objects under `incoming/` expire in 2 days.
- Files are served by a 5-minute signed URL issued after an authorisation check.
- The app's key cannot reach the backup bucket, so a break-in to the app cannot delete backups.
- Local and CI use an S3 emulator in Docker, as before.
- Cloudflare stays in front for DNS, Tunnel, Access, WAF and Turnstile. It carries traffic and stores no files.

## Alternatives considered

- **The split of ADR-0013.** Free downloads for photos, but the country for dish photos could not be promised.
- **A second bucket for the sensitive kinds.** The app would hold both keys, so it adds upkeep without adding protection.

## Consequences

- "All stored files are in India" is now true without exceptions. The privacy notice and the lawyer's question list are shorter.
- One provider and one set of app credentials for files.
- AWS list prices for Mumbai, read from the AWS price list on 3 Dec 2026: storage $0.025 per GB a month, uploads $0.005 per 1,000, downloads $0.0004 per 1,000, data in free, data out free for the first 100 GB a month across the account and then $0.1093 per GB.
- Estimate for one college, assuming 150 students, 45 records a year each and 6 photos a record: about 45 GB of new files a year. That is about $1 a month after the first year, rising by about $1 a month each year until retention removes old batches. Requests cost a few cents.
- Watch data out. The service worker caches photos, so use should stay far below 100 GB a month. If it passes 50 GB, shrink the screen size or lengthen caching before paying for transfer.
- Offered and not yet accepted: a second encrypted backup copy in the other AWS account, in Hyderabad, to survive an account lockout.

## Amendment, 5 Dec 2026: no Docker emulator on the PC

Docker Desktop is not used on the development PC (it is shared and short of memory), so the "S3 emulator in Docker" for local work and CI is replaced by a disk folder behind the same storage interface (`packages/storage`). One function builds every key from `media.kind`, as decided above. Uploads go to an address the server gives: on disk a signed route of the API, on S3 a presigned URL, so the app does the same thing either way. The S3 adapter is written and tested against the real bucket with Phase 0B; until then dev and prod run without file storage and the photo routes say so. The server checks every photo (a JPEG, within a pixel limit) and keeps only the picture, without EXIF, GPS or other metadata; re-encoding on the server with an image library is a later hardening step.

## Amendment, 7 Dec 2026: files pass through the app

Uploads and downloads go through the app on dev and prod as they do on the PC: the browser sends a photo to the app's signed upload address and receives files from the app after its permission check. The app reads and writes S3 with `packages/storage/src/s3.ts`, three calls signed with AWS Signature Version 4 by hand (checked against AWS's published example) instead of the AWS SDK. So the browser never talks to S3: no S3 origin in the page's content security policy, and no CORS rule on the buckets. At one college's volume the extra traffic through the VM is small; presigned addresses can come back behind the same interface if it grows. The adapter was tested against the real dev bucket from the dev API container on 7 Dec 2026 (`docs/qa/phase-0b.md`).

## Amendment, 7 Dec 2026 (later): every photo is compressed on the server

The "later hardening step" of the 5 Dec amendment is done. The server decodes every dish photo with sharp and stores it as a JPEG of at most 2048 px (mozjpeg, quality 80) plus a 640 px copy for lists (`photos/<id>/thumb.jpg`), with no metadata, whatever the phone sent. The phone still shrinks photos first whenever it can; only one that cannot sends the original (up to 25 MB), and the server deletes that upload as soon as it has compressed it. One exception: an iPhone HEIC original cannot be decoded by sharp's prebuilt libvips (HEVC needs libde265, which brings patent licensing), so it is refused with a message telling the student to set the camera to JPEG ("Most compatible"). iPhones normally convert HEIC to JPEG when a web page asks for a photo, and Safari can read HEIC to compress it, so this should be rare. Memory is bounded: one photo compressed at a time and its bytes read only in its turn, a 48 MB budget for uploads held at once, and pixel and bit-depth limits read from the header before decoding (`refusalFor`). Deleting a photo, by its student or by erasure, deletes both files (`mediaFileKeys`).

## Amendment, 28 Dec 2026: large files are streamed (audit A32)

A journal PDF or an access bundle can be tens or hundreds of MB, more than the API (512 MB) or the worker (768 MB) can hold beside everything else. The storage interface gained `stream` (a file as it is read, with its size) and `putStream` (a file kept as it is written). The API sends journal and bundle downloads straight from S3 to the person. The worker builds a bundle as a streaming zip, one of the person's files at a time, and keeps it with an S3 multipart upload in parts of 8 MiB (the app's IAM user's `PutObject` covers the multipart calls); a failed upload is abandoned, and the bucket's rule removes incomplete multipart uploads after a day (RUNBOOK section 4, item 5). Small files (photos, selfies, logos) are still read whole. The multipart path is checked against a fake S3 in `packages/storage/src/s3.test.ts`; check one bundle on dev after the release that brings it.
