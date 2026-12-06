# ADR-0011: Domain and email sending

Status: Accepted (Kishan, 3 Dec 2026), subject to the Phase 0 deliverability test. Amended 7 Dec 2026: the domain is `kodspot.app`, not `kodspot.online` (ADR-0023). Where this record says `kodspot.online`, read `kodspot.app`, registered at Cloudflare Registrar (not Hostinger).

## Context

The product lives on `kodspot.online` (registered at Hostinger, DNS on Cloudflare). `kodspot.in` and `kodspot.com` run other live products and must never be touched or affected. Amazon SES in Mumbai is in Kishan's personal AWS account with `kodspot.com` verified, and another live product sends through it. The VM is in the company AWS account. Praxis must use separate credentials and a separate configuration set so it cannot affect the other product's sending.

## Decision

**Send from a new SES identity for `kodspot.online`.**

- DKIM, a custom MAIL FROM of `mail.kodspot.online`, and DMARC starting at `p=none`, moving to `quarantine` after two clean weeks. All records are on the Cloudflare zone we control.
- From address: `no-reply@kodspot.online`, shown with the college's short name. Reply-To is the college's contact.
- The app sends through **one SMTP adapter** (nodemailer) pointed at the SES Mumbai SMTP endpoint. The configuration set is named in a header. Changing provider is an env change and no AWS SDK is involved.

**Isolation from the other product.**

- A configuration set used only by Praxis, with bounce and complaint events to its own SNS topic.
- A send-only IAM user in the SES account, limited to this identity and this configuration set. Its SMTP credentials are a server secret on the VM.
- An SES tenant with an automatic pause policy, if Mumbai offers the feature (not verified).
- A bounce and complaint webhook marks dead addresses so the principal sees them.
- Addresses are checked for syntax and a mail server before invites go out. Invites are sent in small batches.

**Dev and local send nothing.** Mailpit catches all mail.

**Fallback.** Brevo's free tier (300 a day) is configured but dormant. Only Kishan switches it on, during an SES outage. It is in the EU and is listed as a sub-processor.

**Phase 0 test.** Send to seed inboxes at Gmail, Outlook, Yahoo and a college address. Read the DMARC reports. If inbox placement on `kodspot.online` is poor, sending from a `kodspot.com` address is the fallback, and it needs Kishan's explicit approval.

## Alternatives considered

- **A `kodspot.com` address or subdomain.** Inherits a verified, aged domain, but a burst of bounces from mistyped student emails would hurt the live product's domain reputation.
- **Resend, ZeptoMail, Cloudflare Email Service as primary.** Resend's free tier is 100 a day; ZeptoMail has no ongoing free tier; Cloudflare's needs a paid Workers plan. SES is already in place at $0.10 per 1,000.

## Consequences

- `.online` domains start with weaker trust. Placement must be measured, not assumed.
- The SES account's overall reputation is shared with the other product. The configuration set, validation and batching keep Praxis from harming it.
- SES production access in Mumbai is assumed and must be confirmed.
- Nothing on `kodspot.com` or `kodspot.in` is created, changed or deleted.
