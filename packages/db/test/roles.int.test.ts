// syncSystemRoles (run after every migration): a built-in role in every college holds exactly the
// permissions its default lists, so taking one away in code takes it away everywhere (audit A82).
import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { createDb, syncSystemRoles } from '../src/index.ts';
import { closeDbs, createTenant, platformDb, testUrl } from './helpers.ts';

const ownerDb = createDb(testUrl('TEST_DATABASE_URL_OWNER'), { max: 1 });
afterAll(async () => {
  await ownerDb.destroy();
  await closeDbs();
});

it('adds what a built-in role is missing and removes what its default no longer lists', async () => {
  // A role key of this test's own, so the sync touches nothing of the other test colleges.
  // Role keys are letters and underscores only.
  const key = `synthetic_${randomUUID()
    .replaceAll(/[^a-f]/g, '')
    .slice(0, 12)}`;
  const tenant = await createTenant();
  const { id: roleId } = await platformDb
    .insertInto('roles')
    .values({ tenant_id: tenant.id, key, name: 'Synthetic role', is_system: true })
    .returning('id')
    .executeTakeFirstOrThrow();
  await platformDb
    .insertInto('role_permissions')
    .values(
      ['profile.read', 'catalogue.edit'].map((p) => ({
        tenant_id: tenant.id,
        role_id: roleId,
        permission_key: p,
      })),
    )
    .execute();
  const held = async () =>
    (
      await platformDb
        .selectFrom('role_permissions')
        .select('permission_key')
        .where('role_id', '=', roleId)
        .orderBy('permission_key')
        .execute()
    ).map((r) => r.permission_key);

  await syncSystemRoles(ownerDb, { [key]: { permissions: ['profile.read', 'catalogue.read'] } });
  expect(await held()).toEqual(['catalogue.read', 'profile.read']);

  // A role whose default is now empty keeps nothing.
  await syncSystemRoles(ownerDb, { [key]: { permissions: [] } });
  expect(await held()).toEqual([]);
});
