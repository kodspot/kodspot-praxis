// Who is asking: the session from the signed cookie, then our own rules on top of the auth
// library: account status, per-role idle and absolute limits, roles, permissions and MFA state.
import {
  lookupSession,
  sessionExpired,
  sessionLimits,
  shouldTouch,
  STAFF_ROLES,
  type Auth,
} from '@praxis/auth';
import type { Db } from '@praxis/db';
import type { RequestUser } from '@praxis/shared';

const ACTIVE_STATUSES = new Set(['active', 'invited']);

export interface Loaded {
  user: RequestUser | null;
  /** Cookies to send back: the auth library refreshes them as sessions roll forward. */
  setCookies: string[];
}

export async function loadRequestUser(
  db: Db,
  auth: Auth,
  headers: Headers,
  now = new Date(),
): Promise<Loaded> {
  const found = await lookupSession(auth, headers);
  if (!found) return { user: null, setCookies: [] };
  const setCookies = found.setCookies;

  const [session, user, roles] = await Promise.all([
    db
      .selectFrom('auth_sessions')
      .select(['id', 'created_at', 'last_seen_at', 'last_strong_auth_at', 'last_passkey_auth_at'])
      .where('token', '=', found.token)
      .executeTakeFirst(),
    db
      .selectFrom('users')
      .select([
        'id',
        'tenant_id',
        'email',
        'name',
        'status',
        'must_change_password',
        'two_factor_enabled',
      ])
      .where('id', '=', found.userId)
      .executeTakeFirst(),
    db
      .selectFrom('user_roles')
      .innerJoin('roles', (join) =>
        join
          .onRef('roles.id', '=', 'user_roles.role_id')
          .onRef('roles.tenant_id', '=', 'user_roles.tenant_id'),
      )
      .select('roles.key')
      .where('user_roles.user_id', '=', found.userId)
      .where((eb) =>
        eb.or([eb('user_roles.valid_until', 'is', null), eb('user_roles.valid_until', '>', now)]),
      )
      .execute(),
  ]);
  if (!session || !user) return { user: null, setCookies };

  const roleKeys = [...new Set(roles.map((r) => r.key))].toSorted();
  if (!ACTIVE_STATUSES.has(user.status) || sessionExpired(session, sessionLimits(roleKeys), now)) {
    await db.deleteFrom('auth_sessions').where('id', '=', session.id).execute();
    return { user: null, setCookies };
  }
  if (shouldTouch(session.last_seen_at, now)) {
    await db
      .updateTable('auth_sessions')
      .set({ last_seen_at: now })
      .where('id', '=', session.id)
      .execute();
  }

  const staff = roleKeys.some((r) => STAFF_ROLES.has(r));
  const hasPasskey =
    staff && !user.two_factor_enabled
      ? (
          await db
            .selectFrom('auth_passkeys')
            .select('id')
            .where('user_id', '=', user.id)
            .limit(1)
            .execute()
        ).length > 0
      : false;

  return {
    setCookies,
    user: {
      id: user.id,
      tenantId: user.tenant_id,
      email: user.email,
      name: user.name,
      roles: roleKeys,
      permissions: await effectivePermissions(db, user.id, now),
      mustChangePassword: user.must_change_password,
      mfaEnrolmentRequired: staff && !user.two_factor_enabled && !hasPasskey,
      // Any staff session that has not checked its factor: also one opened before the factor
      // was set up, or a "trusted device" one.
      mfaStepUpRequired:
        staff && (user.two_factor_enabled || hasPasskey) && !session.last_strong_auth_at,
      strongAuthAt: session.last_strong_auth_at,
      passkeyAuthAt: session.last_passkey_auth_at,
      sessionId: session.id,
    },
  };
}

/** Role permissions, plus allow grants, minus deny grants. Expired or revoked rows do not count. */
export async function effectivePermissions(
  db: Db,
  userId: string,
  now: Date,
): Promise<ReadonlySet<string>> {
  const [fromRoles, grants] = await Promise.all([
    db
      .selectFrom('user_roles')
      .innerJoin('role_permissions', (join) =>
        join
          .onRef('role_permissions.role_id', '=', 'user_roles.role_id')
          .onRef('role_permissions.tenant_id', '=', 'user_roles.tenant_id'),
      )
      .select('role_permissions.permission_key')
      .where('user_roles.user_id', '=', userId)
      .where((eb) =>
        eb.or([eb('user_roles.valid_until', 'is', null), eb('user_roles.valid_until', '>', now)]),
      )
      .execute(),
    db
      .selectFrom('user_permission_grants')
      .select(['permission_key', 'effect'])
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .where((eb) => eb.or([eb('valid_until', 'is', null), eb('valid_until', '>', now)]))
      .execute(),
  ]);
  const permissions = new Set(fromRoles.map((r) => r.permission_key));
  for (const g of grants) if (g.effect === 'allow') permissions.add(g.permission_key);
  for (const g of grants) if (g.effect === 'deny') permissions.delete(g.permission_key);
  return permissions;
}
