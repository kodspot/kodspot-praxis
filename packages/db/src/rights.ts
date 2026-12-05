// Who answers rights requests (PRIVACY.md section 6), for the API when one is raised and for the
// nightly job when one nears its date. In the college in context.
import type { Db } from './index.ts';

const KEY = 'rights.manage';

/**
 * Active people who may answer rights requests, by the API's own rule (effectivePermissions in
 * apps/api/src/request-user.ts): a role that has not ended, or an allow grant, and no deny grant.
 */
export async function rightsManagers(db: Db): Promise<string[]> {
  const now = new Date();
  const rows = await db
    .selectFrom('users')
    .select('users.id')
    .where('users.status', '=', 'active')
    .where((eb) => {
      const grant = (effect: 'allow' | 'deny') =>
        eb.exists(
          eb
            .selectFrom('user_permission_grants as g')
            .select('g.id')
            .whereRef('g.user_id', '=', 'users.id')
            .where('g.permission_key', '=', KEY)
            .where('g.effect', '=', effect)
            .where('g.revoked_at', 'is', null)
            .where((w) => w.or([w('g.valid_until', 'is', null), w('g.valid_until', '>', now)])),
        );
      return eb.and([
        eb.or([
          eb.exists(
            eb
              .selectFrom('user_roles as ur')
              .innerJoin('role_permissions as rp', (join) =>
                join
                  .onRef('rp.role_id', '=', 'ur.role_id')
                  .onRef('rp.tenant_id', '=', 'ur.tenant_id'),
              )
              .select('ur.user_id')
              .whereRef('ur.user_id', '=', 'users.id')
              .where('rp.permission_key', '=', KEY)
              .where((w) => w.or([w('ur.valid_until', 'is', null), w('ur.valid_until', '>', now)])),
          ),
          grant('allow'),
        ]),
        eb.not(grant('deny')),
      ]);
    })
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
