# ADR-0023: The product domain is kodspot.app

Status: Accepted (Kishan, 7 Dec 2026). Amends ADR-0010 and ADR-0011.

## Context

The plan put Praxis on `kodspot.online`. During the Phase 0B cloud setup two facts changed that:

- `kodspot.online` already carries Kishan's other work, and its DNS is at Hostinger, not Cloudflare. Moving its nameservers to Cloudflare would move those records too.
- `.online` is one of the cheap endings spam filters distrust, and Praxis mail (invites, password resets) must reach students.

Passkeys are bound to the host (ADR-0005), so the long-term domain had to be fixed before launch.

## Decision

Praxis lives on its own domain, **`kodspot.app`**, registered at Cloudflare Registrar (at cost, auto-renew on, WHOIS privacy, DNSSEC) with DNS on Cloudflare from the start.

| Stage | Host |
|---|---|
| Prod | `praxis-<college>.kodspot.app` (amendment below) |
| Dev | `praxis-dev.kodspot.app`, `praxis-dev-b.kodspot.app` |
| One per college (amendment below) | `praxis-<college>.kodspot.app` (one level, covered by the free wildcard certificate) |

Zone settings: SSL/TLS Full (strict), Always Use HTTPS, minimum TLS 1.2, TLS 1.3, Automatic HTTPS Rewrites, Certificate Transparency Monitoring. HSTS is turned on after launch.

**Email** (replaces the `kodspot.online` parts of ADR-0011, everything else there stands):

- SES identity `kodspot.app` in the personal AWS account (the one that already sends for `kodspot.com`), Easy DKIM 2048-bit, custom MAIL FROM `mail.kodspot.app`, configuration set `praxis-transactional`.
- DMARC `p=none` with reports to `dmarc@kodspot.app`, moving to `quarantine` after two clean weeks.
- A send-only IAM user, `praxis-ses-smtp`, may call `ses:SendRawEmail` only on that identity and configuration set, and only with a `From` in `@kodspot.app`. Tested: sending as `@kodspot.com` with its key is refused.
- Receiving: Cloudflare Email Routing forwards `support@`, `privacy@` and `dmarc@kodspot.app` to Kishan's inbox. Catch-all drops. No paid mailbox.
- First test (7 Dec 2026): SPF, DKIM and DMARC pass; delivered to the inbox.

## Alternatives considered

- **Stay on `kodspot.online`.** Shares a zone and a reputation with unrelated work, and needs a nameserver move that touches it.
- **A subdomain of `kodspot.com` or `kodspot.in`.** Never touched (standing rule).
- **Cheaper endings (`.shop`, `.store`, `.space`).** One-year teaser prices, high renewals, poor mail reputation.
- **Buy at Hostinger for its free mailbox, then transfer.** ICANN blocks a transfer for 60 days, and the mailbox is not needed.

## Consequences

- Nothing on `kodspot.online`, `kodspot.com` or `kodspot.in` was created, changed or removed.
- `.app` is on the browsers' HSTS preload list: plain HTTP never works, which suits the app.
- The domain costs about $14 a year.
- `docs/PRIVACY.md` lists Cloudflare as a processor for traffic and forwarding (it stores no files), and the mailbox the forwarded mail lands in; the legal drafts follow, for the lawyer.

## Amendment, 9 December 2026: one host per college, and the super-admin host

Decided by Kishan (9 Dec 2026). A college's host is `praxis-<college>.kodspot.app`: "praxis" stays in every address, and one level under `kodspot.app` keeps Cloudflare's free certificate (a deeper name such as `kle.praxis.kodspot.app` needs a paid one). `praxis.kodspot.app` is not used for now; it can become a front page.

| Host | What |
|---|---|
| `praxis-kle.kodspot.app` | The college (KLE), prod |
| `praxis-demo.kodspot.app` | A demo college on prod, fictional data only |
| `praxis-admin.kodspot.app` | The super-admin console, prod, behind Cloudflare Access (Kishan only) as well as the app's own passkey sign-in. Until the console exists it serves no college: the app answers "not found" |
| `praxis-dev.kodspot.app`, `praxis-dev-b.kodspot.app` | Dev, unchanged |

Passkeys bind to the exact host (ADR-0005), so a college's host is fixed before its staff enrol. Each host is a public hostname on the prod Tunnel and on the Turnstile widget `praxis-prod`.

