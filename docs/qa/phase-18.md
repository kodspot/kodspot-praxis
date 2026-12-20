# Phase 18 QA: the college's name, logo and app icon

## 18a: The principal names the college and adds its logo; app icons for every phone (ADR-0030)

**What changed (Kishan, 16 Dec 2026).**
- Settings › College name and logo: the full name, short name and app name; upload, replace or remove the logo (PNG, JPEG or WebP); previews of the icon on an iPhone, on Android and in a browser tab. The principal only (`settings.manage`), each change after a fresh passkey or code check, audited; everyone sees it at once (the host cache is dropped).
- `set_college_names()`: the one, narrow way the app changes `tenants.name` and `short_name` (migration `20261218090000_college_names`).
- The logo is made at most 1024 px on the device (under the 1 MB request limit); the server reads its real format (PNG, JPEG or WebP only, 16 MP at most), refuses one that shows nothing on white, flattens it on white, trims its plain margin and keeps one JPEG (`tenant_logo`), which the printed journal already prints. The old logo's file goes at once or with the nightly purge, which now covers logos.
- Icons from one master (the logo on white inside the maskable safe circle, or a new monogram drawn by Typst on the college colour): 32 (tab), 180 (iPhone home screen), 192 and 512 (rounded) and maskable 512 PNGs, versioned in the manifest; PNG favicon and apple-touch-icon; push notifications use the PNG. Work in progress is shared; a Typst failure falls back to a plain icon.
- The setup guide PDF gains section 2, "Your college's name and logo".
- Docs: ADR-0030, SPEC J1.17, DATA_MODEL, SECURITY, PLAN Phase 18.

**Tests run.** Integration: branding (7: every icon size and the manifest; rename shown at once, audited, refused to a professor; a logo trimmed and kept as JPEG, shown in the icons, replaced with the old one gone; removal back to the monogram; an unreadable, small or non-principal upload and a stale session refused; an SVG labelled PNG and a white mark on clear refused; the night purging a half-saved logo); platform (the demo icon unchanged). Browser: `branding.spec.ts` on phone and laptop with a logo of more than 1.5 MB.

**Review.** Round 1 FAIL (large logos over the request limit; the label trusted, not the bytes; logos never purged; repeated Typst runs from a signed-out route; a white logo kept blank); round 2 PASS.

**Release.** v0.5.0 (tag on `76c93fa`) went to prod on 16 Dec 2026 with Kishan's approval in GitHub: a backup, the migration (`college_names`), then the image dev ran (`sha256:ac65b7de…`). Every service healthy, `/readyz` 200 on praxis-demo and praxis-kle, every icon size served as PNG, and the demo's monogram drawn by Typst on prod.

**For Kishan to check.** On the real college, upload the logo; add the app to an iPhone's and an Android phone's home screen and look at the icon.

## 18b: The Dashboard and its latest dish photos

**What changed (Kishan, 16 Dec 2026).** Staff see "Dashboard" in the menu and the way back (students keep "Today"). Under the principal's figures, and near the top of a professor's page, "Latest from the kitchens": the newest dish photos (today's first), each with its dish, student, URN, batch and time; a photo opens the student's sheet (Kishan chose this over a details panel, to be faster). New read-only route `GET /api/photos/latest` (`sessions.manage`): the principal's whole college, a professor's batches they teach now, each row checked with `can(records.read)`; photos load through the existing guarded photo address. SPEC J1.18.

**Tests run.** Integration: `latest-photos.int.test.ts` (3: the principal sees every batch, newest first; a professor only theirs; a student refused, another college empty). Browser: navigation (the principal opens Dashboard and sees the photos), dashboard and my-records on phone and laptop, axe clean (it caught a link name that did not contain its words; fixed).

**Review.** Round 1 FAIL (missing tests: a professor who left a batch, hidden photos, opening a tile; suggested an index and the last "Today" for staff); round 2 PASS.

**Release.** v0.6.0 (tag on `a8eaf76`) went to prod on 16 Dec 2026 with Kishan's approval in GitHub: a backup, the migration (`recent_dish_photos`), then the image dev ran (`sha256:fe9291e6…`). Every service healthy; `/readyz` 200 on praxis-demo and praxis-kle; the photo list refuses a signed-out request (401).

