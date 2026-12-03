// The tenant-aware pool and row-level security keep colleges apart (ADR-0002).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, runWithTenant, sql } from '../src/index.ts';
import {
  appDb,
  closeDbs,
  createTenant,
  createUser,
  platformDb,
  testUrl,
  type TestTenant,
} from './helpers.ts';

let a: TestTenant;
let b: TestTenant;

beforeAll(async () => {
  [a, b] = await Promise.all([createTenant(), createTenant()]);
  await Promise.all([createUser(a.id), createUser(a.id), createUser(b.id)]);
});
afterAll(closeDbs);

const userTenants = () => appDb.selectFrom('users').select('tenant_id').execute();

describe('tenant isolation', () => {
  it('shows no rows when no tenant is in context', async () => {
    expect(await userTenants()).toEqual([]);
    expect(await appDb.selectFrom('tenants').select('id').execute()).toEqual([]);
  });

  it("shows only the tenant's own rows, and only its own tenant row", async () => {
    const rows = await runWithTenant(a.id, userTenants);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.tenant_id === a.id)).toBe(true);
    const tenants = await runWithTenant(b.id, () =>
      appDb.selectFrom('tenants').select('id').execute(),
    );
    expect(tenants).toEqual([{ id: b.id }]);
  });

  it('fills tenant_id from the context and refuses rows for another tenant', async () => {
    const row = await runWithTenant(a.id, () =>
      appDb
        .insertInto('users')
        .values({ email: 'new.person@example.com', name: 'Synthetic New' })
        .returning('tenant_id')
        .executeTakeFirstOrThrow(),
    );
    expect(row.tenant_id).toBe(a.id);
    await expect(
      runWithTenant(a.id, () =>
        appDb
          .insertInto('users')
          .values({ tenant_id: b.id, email: 'smuggled@example.com', name: 'Synthetic Smuggled' })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot update or delete another tenant's rows", async () => {
    const result = await runWithTenant(a.id, () =>
      appDb
        .updateTable('users')
        .set({ name: 'Renamed' })
        .where('tenant_id', '=', b.id)
        .executeTakeFirst(),
    );
    expect(result.numUpdatedRows).toBe(0n);
    const deleted = await runWithTenant(a.id, () =>
      appDb.deleteFrom('users').where('tenant_id', '=', b.id).executeTakeFirst(),
    );
    expect(deleted.numDeletedRows).toBe(0n);
  });

  it('keeps tenants apart when connections are reused under concurrency', async () => {
    // Two connections shared by 200 interleaved requests from two colleges.
    const small = createDb(testUrl('TEST_DATABASE_URL_APP'), { max: 2 });
    try {
      const results = await Promise.all(
        Array.from({ length: 200 }, (_, i) => {
          const tenant = i % 2 ? a : b;
          return runWithTenant(tenant.id, async () => {
            const rows = await small.selectFrom('users').select('tenant_id').execute();
            return rows.every((r) => r.tenant_id === tenant.id) && rows.length > 0;
          });
        }),
      );
      expect(results.every(Boolean)).toBe(true);
      // After all of that, a checkout with no tenant still sees nothing.
      expect(await small.selectFrom('users').select('id').execute()).toEqual([]);
    } finally {
      await small.destroy();
    }
  });

  it("refuses a reference to another tenant's row even where row-level security is bypassed", async () => {
    const role = await platformDb
      .insertInto('roles')
      .values({ tenant_id: b.id, key: 'student', name: 'Student' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const user = await createUser(a.id);
    await expect(
      platformDb
        .insertInto('user_roles')
        .values({ tenant_id: a.id, user_id: user.id, role_id: role.id })
        .execute(),
    ).rejects.toThrow(/foreign key/);
  });

  it('rejects a malformed tenant id before any query', () => {
    expect(() => runWithTenant("' or 1=1 --", () => 1)).toThrow('runWithTenant needs a tenant id');
  });
});

const resolve = (host: string) =>
  sql<{ id: string | null }>`select resolve_tenant(${host}) as id`
    .execute(appDb)
    .then((r) => r.rows[0]?.id);

describe('resolve_tenant', () => {
  it('maps a host to its college with no tenant in context, ignoring case', async () => {
    expect(await resolve(a.host)).toBe(a.id);
    expect(await resolve(b.host.toUpperCase())).toBe(b.id);
    expect(await resolve('unknown.test.localhost')).toBeNull();
  });

  it('does not resolve a suspended college', async () => {
    const c = await createTenant();
    await platformDb
      .updateTable('tenants')
      .set({ status: 'suspended' })
      .where('id', '=', c.id)
      .execute();
    expect(await resolve(c.host)).toBeNull();
  });
});
