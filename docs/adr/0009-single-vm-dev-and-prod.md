# ADR-0009: Dev and prod on one VM

Status: Accepted (Kishan, 3 Dec 2026)

## Context

Hosting is fixed: one AWS EC2 VM in Mumbai paid from credits, Cloudflare in front, the smallest VM that fits. Dev and prod share the VM but must be fully separate, and dev must never starve prod. Kishan's workflow tests every change against live dev before it reaches prod. Only one college uses the system at launch.

## Decision

- **VM:** `t4g.medium` (2 vCPU, 4 GB, ARM), Ubuntu 24.04 LTS, `ap-south-1`, in the company AWS account. 40 GB encrypted gp3 disk. $0.0224 an hour, about $16.35 a month.
- **Network:** one public IPv4 address for outbound traffic and **zero inbound rules**. All traffic arrives through Cloudflare Tunnel. Shell access is AWS SSM Session Manager. There is no SSH port.
- **Two Compose projects,** `praxis-dev` and `praxis-prod`. Each has its own network, PostgreSQL, credentials, buckets, Tunnel and env file. Nothing is shared except the kernel and the error tracker.
- **Limits:** every dev container has a memory cap and dev as a whole has a CPU cap. The VM has 2 GB of swap.
- **Dev access:** Cloudflare Access login. Synthetic data only.

Memory plan in MB: prod app 300 (limit 512), worker 300 (768), PostgreSQL 600 (1024), cloudflared 50. Dev app 256, worker 384, PostgreSQL 320, cloudflared 50, Mailpit 30. Bugsink 200. OS and Docker 400. About 2.9 GB typical.

**Scale path:** stop dev outside work sessions; then dev on its own `t4g.small`; then `t4g.large`; then the database on its own VM; then a second app VM as another Tunnel replica.

**Split dev from prod when:** prod memory stays above 75% for a week, any out-of-memory kill happens, lab-hour p95 latency passes 800 ms, or a second college signs.

## Alternatives considered

- **A 2 GB VM.** Does not fit both stacks.
- **Two VMs from day one.** Doubles the cost for one college.
- **An IPv6-only VM, to avoid the IPv4 charge.** GitHub's image registry could not be confirmed to work over IPv6, and a NAT gateway is ruled out. The public IPv4 costs $3.65 a month.
- **Managed database (RDS).** About $15 or more a month extra.

## Consequences

- The public IPv4 is a deviation from "avoid public IPv4 charges", accepted on 3 Dec 2026.
- A VM failure takes down dev and prod together. Recovery is a new VM plus a database restore; the target is under 2 hours and is proved by the restore drill.
- Heavy tests (k6, ZAP) run at night IST. The one full-class load run before go-live targets the prod stack with a synthetic college.
- The monthly restore drill uses a throwaway stack, never dev, because dev may hold only synthetic data.
- Image architectures other than Typst's were not re-verified on 3 Dec 2026 (network error). Check Bugsink's arm64 image at setup. Amended 7 Dec 2026: Bugsink publishes an arm64 image (`docs/qa/phase-0b.md`).
