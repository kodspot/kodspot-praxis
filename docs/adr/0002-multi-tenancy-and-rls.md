# ADR-0002: Multi-tenancy and row-level security

Status: Accepted (Kishan, 3 Dec 2026)

## Context

One college uses the product now, but it must be sellable to other colleges without a rewrite. A leak between colleges is the worst failure this product can have. AI writes the code, so isolation cannot depend on every query remembering a filter.

## Decision

Shared tables, one database, with isolation enforced by PostgreSQL.

1. Every tenant table has `tenant_id` with forced row-level security and one uniform policy: `tenant_id = current_tenant_id()`.
2. The tenant is resolved from the request's host name.
3. A tenant-aware connection pool sets the `app.tenant_id` session setting on **every connection checkout**, from the request context. With no tenant in context the setting is empty and every policy returns no rows.
4. `tenant_id` columns default from the same setting. Application code never supplies it.
5. The auth library is given the same pool, so its queries are tenant-scoped too, and the same email can exist in two colleges.
6. Foreign keys between tenant tables are composite, `(tenant_id, id)`, so a row cannot reference another tenant's row. Row-level security alone does not stop that.
7. Three database roles: `praxis_owner` (migrations), `praxis_app` (runtime, cannot bypass RLS), `praxis_platform` (super-admin CLI only, separate credentials). The owner and platform roles bypass RLS: the owner so that `resolve_tenant()` and data migrations can see every college, the platform role so that the CLI can create colleges. Request code never uses either.
8. A test reads the Postgres catalog and fails if any table lacks `tenant_id`, forced RLS or the policy, apart from a short allow-list of global tables.
9. Record-level rules (own records, own batches) stay in `can()` in application code.

## Alternatives considered

- **Schema or database per tenant.** Strong isolation, but every migration runs once per college and each college costs memory on a small VM.
- **Filtering in application code only.** One forgotten `WHERE` leaks a college.
- **`SET LOCAL` inside one transaction per request.** Works, but the auth library opens its own connections, so its queries would escape the tenant scope.

## Consequences

- Background jobs must wrap their work in `runWithTenant(tenantId, ...)`. A job with no tenant sees nothing, which is the safe failure.
- The pattern needs direct connections. A transaction-mode pooler such as PgBouncer would break session settings and would need `SET LOCAL` instead.
- Each checkout costs one extra round trip to set the tenant. On the same host this is well under a millisecond.
- Nothing outside `packages/db` may open a database connection. A lint rule enforces this.
- Phase 0 exit test: the same email in two tenants signs in to the right one only, and an interleaved concurrency test shows no cross-tenant rows.
