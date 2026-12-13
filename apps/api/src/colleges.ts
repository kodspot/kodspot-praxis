// Setting up a college and giving people roles. Used by the super-admin CLI, the local seed and
// the dev-only test API.
import { sql, writeAudit, type Db } from '@praxis/db';
import { DEFAULT_COURSES, DEFAULT_ROLES, DEFAULT_UNITS, type RoleKey } from '@praxis/shared';

export interface NewCollege {
  name: string;
  shortName: string;
  slug: string;
  /** The first host is the primary one. */
  hosts: string[];
  appName?: string;
}

/** Needs the platform role: it creates a tenant, which the app role cannot. */
export function createCollege(platformDb: Db, college: NewCollege): Promise<string> {
  return platformDb.transaction().execute(async (trx) => {
    const { id } = await trx
      .insertInto('tenants')
      .values({ name: college.name, short_name: college.shortName, slug: college.slug })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('tenant_domains')
      .values(college.hosts.map((host, i) => ({ tenant_id: id, host, is_primary: i === 0 })))
      .execute();
    await trx
      .insertInto('tenant_branding')
      .values({ tenant_id: id, app_name: college.appName ?? college.shortName })
      .execute();
    for (const [key, role] of Object.entries(DEFAULT_ROLES)) {
      if (key === 'super_admin') continue; // exists only in the platform tenant
      const { id: roleId } = await trx
        .insertInto('roles')
        .values({ tenant_id: id, key, name: role.name, is_system: true })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (role.permissions.length > 0) {
        await trx
          .insertInto('role_permissions')
          .values(
            role.permissions.map((p) => ({ tenant_id: id, role_id: roleId, permission_key: p })),
          )
          .execute();
      }
    }
    await trx
      .insertInto('units')
      .values(
        DEFAULT_UNITS.map((u) => ({
          tenant_id: id,
          code: u.code,
          name: u.name,
          dimension: u.dimension,
          to_base_factor: u.toBase,
        })),
      )
      .execute();
    // The default courses, top ones first so those below can point at them.
    const courseIds = new Map<string, string>();
    for (const [i, course] of DEFAULT_COURSES.entries()) {
      const parent = 'parent' in course ? courseIds.get(course.parent) : undefined;
      const { id: courseId } = await trx
        .insertInto('courses')
        .values({
          tenant_id: id,
          key: course.key,
          name: course.name,
          position: (i + 1) * 10,
          is_offered: !('offered' in course) || course.offered,
          parent_id: parent ?? null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      courseIds.set(course.key, courseId);
    }
    await writeAudit(trx, {
      tenantId: id,
      actorKind: 'platform',
      action: 'college.created',
      entityType: 'tenant',
      entityId: id,
      after: { slug: college.slug, hosts: college.hosts },
    });
    return id;
  });
}

/**
 * Runs in the tenant in context. The explicit tenant filter matters for the platform role, which
 * bypasses row-level security and would otherwise see every college's roles.
 */
export async function assignRole(db: Db, userId: string, role: RoleKey): Promise<void> {
  const { id } = await db
    .selectFrom('roles')
    .select('id')
    .where('tenant_id', '=', sql<string>`current_tenant_id()`)
    .where('key', '=', role)
    .executeTakeFirstOrThrow(() => new Error(`This college has no ${role} role`));
  await db.insertInto('user_roles').values({ user_id: userId, role_id: id }).execute();
}
