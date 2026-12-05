// Who answers rights requests (PRIVACY.md section 6), for the API when one is raised and for the
// nightly job when one nears its date. In the college in context.
import type { Db } from './index.ts';

/** Active people whose role lets them answer rights requests (`rights.manage`). */
export async function rightsManagers(db: Db): Promise<string[]> {
  const rows = await db
    .selectFrom('users')
    .innerJoin('user_roles', (join) =>
      join
        .onRef('user_roles.user_id', '=', 'users.id')
        .onRef('user_roles.tenant_id', '=', 'users.tenant_id'),
    )
    .innerJoin('role_permissions', (join) =>
      join
        .onRef('role_permissions.role_id', '=', 'user_roles.role_id')
        .onRef('role_permissions.tenant_id', '=', 'user_roles.tenant_id'),
    )
    .select('users.id')
    .distinct()
    .where('role_permissions.permission_key', '=', 'rights.manage')
    .where('users.status', '=', 'active')
    .execute();
  return rows.map((r) => r.id);
}

/** One inbox entry each, linking to the requests screen. */
export async function tellRightsManagers(
  db: Db,
  entry: { type: 'rights_raised' | 'rights_due'; title: string; body: string },
  except?: string,
): Promise<void> {
  const ids = (await rightsManagers(db)).filter((id) => id !== except);
  if (ids.length === 0) return;
  await db
    .insertInto('notifications')
    .values(
      ids.map((id) => ({
        user_id: id,
        type: entry.type,
        title: entry.title,
        body: entry.body,
        link: '/rights',
      })),
    )
    .execute();
}
