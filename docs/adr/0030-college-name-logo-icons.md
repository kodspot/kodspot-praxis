# ADR-0030: The principal names the college and adds its logo; the app's icons are made from it

Status: Accepted (Kishan, 16 Dec 2026: "the principal should set the name and the logo of the college, and change them in the future; the app icon should be right for every phone").

## Context

The college's name was set once by the operator (`tenant:create`) and the app's only icon was a monogram SVG. iOS does not use an SVG for the home screen, so an iPhone showed a screenshot instead; no PNG sizes, no maskable icon for Android launchers, and no way for the college to show its own logo, although the journal template already printed one.

## Decision

- **Names.** The principal (`settings.manage`) changes the college's full name, short name and app name in Settings, after a fresh passkey or code check; audited with the old and new values. The app's database role still cannot write `tenants`: one `security definer` function, `set_college_names`, changes those two columns of the college in context and nothing else (never its address, slug or status). The app name stays in `tenant_branding`. The host-to-college cache is dropped at once, so everyone sees the change.
- **Logo.** The principal picks a PNG, JPEG or WebP (at most 20 MB); the device makes it at most 1024 px before sending (under the 1 MB request limit), and the server checks its bytes are really PNG, JPEG or WebP (at most 16 megapixels), refuses a white mark on a clear background (it would vanish on white), flattens it on white, trims its plain margin, keeps at most 1024 px, and stores one JPEG (`media.kind = tenant_logo`, S3, ADR-0017). The printed journal already reads it. Replacing or removing it deletes the old file at once, or the nightly purge does; a logo whose saving failed is purged within the hour. The logo is served signed out too, for the sign-in page.
- **Icons.** One 1024 px master: the logo on white inside the circle a maskable icon keeps, or before there is a logo, the college's monogram drawn by Typst (its initials in Fraunces on a gradient of the college colour, inside a plate's rim). From it, PNGs: 32 (browser tab), 180 (iPhone home screen, full-bleed), 192 and 512 (rounded, `any`) and 512 maskable (full-bleed). The manifest names them with a version that changes with the logo or the monogram, so phones fetch the new one. Made icons are kept in memory.

## Alternatives

- **The operator changes names on request.** Rejected: Kishan wants the college to own it.
- **Letting the app role update `tenants`.** Rejected: it holds the college's status and slug; one narrow function is safer.
- **Storing every icon size as a file.** Rejected: they are made from one master in milliseconds and kept in memory.

## Consequences

- An installed app shows a new icon after the phone next reads the manifest; an iPhone needs the app added to the home screen again. Settings says so.
- An SVG logo is not accepted (scripts inside SVG); PNG, JPEG or WebP only.
