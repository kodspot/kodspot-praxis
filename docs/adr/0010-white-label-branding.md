# ADR-0010: White-label branding and tenant domains

Status: Accepted (Kishan, 3 Dec 2026)

## Context

Inside the app users see the college's logo and name: login, header, PWA icon and name, PDFs. "Powered by KodSpot" appears in the footer. Branding is per-tenant configuration. The product will be sold to other colleges later. Session cookies must be host-only and subdomains one level deep.

## Decision

**One origin per tenant.** The host name identifies the college.

- The server renders three things per host from `tenant_branding`: the page head (title, theme colour, Apple touch icon), `/manifest.webmanifest` (name, short name, icons, `id`, `start_url`, `scope`), and the icon files.
- Icons (192, 512, maskable, Apple touch) are generated with sharp when the principal or super-admin uploads the logo.
- A tenant's accent colour is accepted only if it passes the contrast checks in `docs/DESIGN_SYSTEM.md`.
- The footer always says "Powered by KodSpot".

**Hosts.**

| Stage | Host | Tenant |
|---|---|---|
| Prod | `praxis-kle.kodspot.app` | The college (one host per college, `praxis-<college>.kodspot.app`; ADR-0023 amendment) |
| Prod | `praxis-demo.kodspot.app` | A demo college, fictional data only |
| Dev | `praxis-dev.kodspot.app` | Synthetic college A |
| Dev | `praxis-dev-b.kodspot.app` | Synthetic college B, for isolation tests |
| Local | `<name>.localhost` | Any |

**Later, for SaaS:** each college gets `praxis-<college>.kodspot.app` (ADR-0023 amendment, 9 Dec 2026), covered by the free wildcard certificate (one level), and college-owned domains come through Cloudflare for SaaS. The base domain is a config value. Amended 7 Dec 2026: the product domain is `kodspot.app` (ADR-0023).

## Alternatives considered

- **Path-based tenants** (`/college-a/...`). All colleges would share cookies, storage, passkeys and a single installed app with one icon and name.
- **One shared PWA with a college switcher.** No per-college icon or name on the home screen.
- **Deeper subdomains** (`college.praxis.kodspot.app`). Needs a paid certificate.

## Consequences

- Separate origins give separate cookies, storage, passkeys and push subscriptions for free, which is also the strongest client-side isolation.
- A person who belongs to two colleges has two accounts.
- A new college needs a DNS record, a Tunnel route and a `tenant_domains` row.
- iOS reads the icon from the page's own tags, so the HTML shell must be rendered per host and cannot be a single static file.
- The second dev host exists only so cross-tenant tests run across two real origins.
