import { runWithTenant, sql, type Db } from '@praxis/db';

export interface Tenant {
  id: string;
  name: string;
  /** Its slug: a demo college's ends in "demo" (demo-refresh.ts). */
  slug: string;
  shortName: string;
  appName: string;
  accentColor: string | null;
  timezone: string;
}

/**
 * Host name to college, cached for a minute. Unknown hosts are not cached, so random Host
 * headers cannot fill the cache.
 */
export function createTenantResolver(
  db: Db,
  ttlMs = 60_000,
): (hostname: string) => Promise<Tenant | null> {
  const cache = new Map<string, { tenant: Tenant; expires: number }>();
  return async (hostname) => {
    const host = hostname.toLowerCase();
    const hit = cache.get(host);
    if (hit && hit.expires > Date.now()) return hit.tenant;
    const { rows } = await sql<{ id: string | null }>`select resolve_tenant(${host}) as id`.execute(
      db,
    );
    const id = rows[0]?.id;
    if (!id) return null;
    const row = await runWithTenant(id, () =>
      db
        .selectFrom('tenants')
        .leftJoin('tenant_branding', 'tenant_branding.tenant_id', 'tenants.id')
        .select([
          'tenants.id',
          'tenants.name',
          'tenants.slug',
          'tenants.short_name',
          'tenants.timezone',
          'tenant_branding.app_name',
          'tenant_branding.accent_color',
        ])
        .executeTakeFirstOrThrow(),
    );
    const tenant: Tenant = {
      id: row.id,
      name: row.name,
      slug: row.slug,
      shortName: row.short_name,
      appName: row.app_name ?? row.short_name,
      accentColor: row.accent_color,
      timezone: row.timezone,
    };
    cache.set(host, { tenant, expires: Date.now() + ttlMs });
    return tenant;
  };
}
