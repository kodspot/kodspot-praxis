// The college's stores (Phase 21b; Kishan, 21 Dec 2026): where ingredients are kept, who manages
// each store, and which store a lab's practicals draw from. Everything here is set up by the
// principal (`settings.manage`); the register itself comes with Phase 21c.
// A Stores Manager sees the stores, never people: managers' names go to the principal only.
import { sql, writeAudit, type Db } from '@praxis/db';
import { can, ITEM_STATUS, type RequestUser } from '@praxis/shared';
import { z } from 'zod';
import { effectivePermissions } from '../request-user.ts';
import { HttpError, requireRecentCheck, uniqueOr409, type Router } from '../routes.ts';
import { setSettings, setting } from '../settings.ts';
import { todayIn } from './sessions.ts';

const IdParams = z.object({ id: z.uuid() });
const StoreName = z.string().trim().min(1).max(80);
const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);
const notFound = () => new HttpError(404, 'not_found', 'There is no such store.');
const NAME_TAKEN = 'Another store of your college has this name.';

const StoreView = z.object({
  id: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  status: z.string(),
  /** The signed-in person manages this store (the principal manages every one). */
  mine: z.boolean(),
  /** The labs whose practicals draw from it; the default store also serves every other lab. */
  labs: z.array(z.object({ id: z.string(), name: z.string() })),
  /** Who manages it beside the principal: for the principal only. */
  managers: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
});

/** The college's default store, made the first time it is needed. */
export async function defaultStore(trx: Db): Promise<string> {
  // One at a time per college, so two first uses do not make two.
  await sql`select pg_advisory_xact_lock(hashtext('stores:default:' || current_tenant_id()::text))`.execute(
    trx,
  );
  const found = await trx
    .selectFrom('stores')
    .select('id')
    .where('is_default', '=', true)
    .executeTakeFirst();
  if (found) return found.id;
  const made = await trx
    .insertInto('stores')
    .values({ name: 'Main store', is_default: true })
    .returning('id')
    .executeTakeFirstOrThrow();
  return made.id;
}

/** May this person keep this store? The principal every store; others the ones they are given. */
export async function managesStore(db: Db, user: RequestUser, storeId: string): Promise<boolean> {
  if (!can(user, 'stores.manage')) return false;
  if (can(user, 'settings.manage')) return true;
  const row = await db
    .selectFrom('store_managers')
    .select('id')
    .where('store_id', '=', storeId)
    .where('user_id', '=', user.id)
    .executeTakeFirst();
  return row !== undefined;
}

export function registerStores(router: Router, db: Db): void {
  const list = async (user: RequestUser) => {
    const principal = can(user, 'settings.manage');
    const [stores, labs, managers] = await Promise.all([
      db
        .selectFrom('stores')
        .select(['id', 'name', 'is_default', 'status'])
        .$if(!principal, (q) => q.where('status', '=', ITEM_STATUS.active))
        .orderBy('is_default', 'desc')
        .orderBy('name')
        .execute(),
      db
        .selectFrom('labs')
        .select(['id', 'name', 'store_id'])
        .where('status', '=', ITEM_STATUS.active)
        .where('store_id', 'is not', null)
        .orderBy('name')
        .execute(),
      db
        .selectFrom('store_managers as m')
        .innerJoin('users as u', 'u.id', 'm.user_id')
        .select(['m.store_id', 'u.id', 'u.name'])
        .orderBy('u.name')
        .execute(),
    ]);
    return stores.map((s) => ({
      id: s.id,
      name: s.name,
      isDefault: s.is_default,
      status: s.status,
      mine:
        can(user, 'stores.manage') &&
        (principal || managers.some((m) => m.store_id === s.id && m.id === user.id)),
      labs: labs.filter((l) => l.store_id === s.id).map((l) => ({ id: l.id, name: l.name })),
      ...(principal
        ? {
            managers: managers
              .filter((m) => m.store_id === s.id)
              .map((m) => ({ id: m.id, name: m.name })),
          }
        : {}),
    }));
  };

  // Whether the college uses the stores at all, for the app's menu; the stores themselves below.
  router.guarded({
    method: 'GET',
    url: '/api/stores',
    permission: 'stores.read',
    response: z.object({ enabled: z.boolean(), stores: z.array(StoreView) }),
    handler: async ({ user }) => {
      const enabled = await setting(db, 'stores.enabled');
      return { enabled, stores: enabled ? await list(user) : [] };
    },
  });

  // What a student's new sheet starts with as each line's price (Phase 21e): the Catalogue's rate,
  // what the practical's store last paid, or none.
  const Settings = z.object({
    enabled: z.boolean(),
    // Left out, the principal's choice stays: an older screen, or a switch of the stores alone,
    // must not set it back (review, 21 Dec 2026).
    defaultRate: z.enum(['catalogue', 'store', 'none']).optional(),
  });
  const readSettings = async () => {
    const rate = await setting(db, 'costing.default_rate');
    return {
      enabled: await setting(db, 'stores.enabled'),
      defaultRate:
        rate === 'store'
          ? ('store' as const)
          : rate === 'none'
            ? ('none' as const)
            : ('catalogue' as const),
    };
  };
  router.guarded({
    method: 'GET',
    url: '/api/settings/stores',
    permission: 'settings.manage',
    response: Settings,
    handler: readSettings,
  });
  // Turning the stores on makes the college's first store, so there is nothing else to set up.
  router.guarded({
    method: 'PUT',
    url: '/api/settings/stores',
    permission: 'settings.manage',
    body: Settings,
    response: Settings,
    handler: async ({ user, body, req }) => {
      const before = await readSettings();
      await db.transaction().execute(async (trx) => {
        await setSettings(trx, user.id, { 'stores.enabled': body.enabled });
        if (body.defaultRate !== undefined)
          await setSettings(trx, user.id, { 'costing.default_rate': body.defaultRate });
        if (body.enabled) await defaultStore(trx);
        // Turned on for the first time: practicals from today on are counted, none before (review,
        // 21 Dec 2026). That day stays when they are switched off and on again: what the practicals
        // use is counted meanwhile too, so nothing is missed (audit A16).
        if (body.enabled && !before.enabled && !(await setting(trx, 'stores.counted_from'))) {
          const zone = (
            await trx.selectFrom('tenants').select('timezone').executeTakeFirstOrThrow()
          ).timezone;
          await setSettings(trx, user.id, { 'stores.counted_from': todayIn(zone) });
        }
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.stores_changed',
          entityType: 'tenant_settings',
          before,
          after: body,
          requestId: req.id,
        });
      });
      return readSettings();
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/stores',
    permission: 'settings.manage',
    body: z.object({ name: StoreName }),
    response: z.object({ id: z.string() }),
    handler: async ({ user, body, req }) =>
      uniqueOr409(
        db.transaction().execute(async (trx) => {
          // The first store is the default one, whatever it is called.
          await defaultStore(trx);
          const { id } = await trx
            .insertInto('stores')
            .values({ name: body.name })
            .returning('id')
            .executeTakeFirstOrThrow();
          await writeAudit(trx, {
            actorId: user.id,
            action: 'store.created',
            entityType: 'store',
            entityId: id,
            after: { name: body.name },
            requestId: req.id,
          });
          return { id };
        }),
        NAME_TAKEN,
        'name',
      ),
  });

  // Rename, archive or bring back a store. The default store is always in use; an archived
  // store's labs go back to the default one.
  router.guarded({
    method: 'PATCH',
    url: '/api/stores/:id',
    permission: 'settings.manage',
    params: IdParams,
    body: z.object({ name: StoreName.optional(), archived: z.boolean().optional() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) =>
      uniqueOr409(
        db.transaction().execute(async (trx) => {
          const store = await trx
            .selectFrom('stores')
            .select(['id', 'name', 'is_default', 'status'])
            .where('id', '=', params.id)
            .forUpdate()
            .executeTakeFirst();
          if (!store) throw notFound();
          if (body.archived && store.is_default)
            throw invalid('archived', 'The main store is always in use: it cannot be archived.');
          const status =
            body.archived === undefined
              ? store.status
              : body.archived
                ? ITEM_STATUS.archived
                : ITEM_STATUS.active;
          await trx
            .updateTable('stores')
            .set({ name: body.name ?? store.name, status })
            .where('id', '=', store.id)
            .execute();
          if (status === ITEM_STATUS.archived)
            await trx
              .updateTable('labs')
              .set({ store_id: null })
              .where('store_id', '=', store.id)
              .execute();
          await writeAudit(trx, {
            actorId: user.id,
            action: 'store.changed',
            entityType: 'store',
            entityId: store.id,
            before: { name: store.name, status: store.status },
            after: { name: body.name ?? store.name, status },
            requestId: req.id,
          });
          return { ok: true as const };
        }),
        NAME_TAKEN,
        'name',
      ),
  });

  // Who may be given a store: active people who hold `stores.manage`, by role or by a grant.
  router.guarded({
    method: 'GET',
    url: '/api/stores/candidates',
    permission: 'settings.manage',
    // With the email: two people of one name must be told apart before one is given a store.
    response: z.array(z.object({ id: z.string(), name: z.string(), email: z.string() })),
    handler: async () => {
      const people = await db
        .selectFrom('users as u')
        .select(['u.id', 'u.name', 'u.email'])
        .where('u.status', 'in', ['active', 'invited'])
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('user_roles as ur')
              .innerJoin('roles as r', 'r.id', 'ur.role_id')
              .select('ur.id')
              .whereRef('ur.user_id', '=', 'u.id')
              .where('r.key', 'in', ['stores_manager', 'professor']),
          ),
        )
        .orderBy('u.name')
        .execute();
      const now = new Date();
      const held = await Promise.all(
        people.map(async (x) => (await effectivePermissions(db, x.id, now)).has('stores.manage')),
      );
      return people.filter((_, i) => held[i]);
    },
  });

  // The whole list of a store's managers, replaced. Giving someone a store is giving them its
  // stock to change, so it asks for a fresh check like other changes of who may do what.
  router.guarded({
    method: 'PUT',
    url: '/api/stores/:id/managers',
    permission: 'settings.manage',
    params: IdParams,
    body: z.object({
      userIds: z.array(z.uuid()).max(40),
      /** The list as the principal read it (audit A64): one changed since is never undone unseen. */
      was: z.array(z.uuid()).max(40).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      requireRecentCheck(user);
      const userIds = [...new Set(body.userIds)];
      const now = new Date();
      // Only those newly given the store are checked: someone already on it who was blocked, or
      // whose grant ended, must still be removable (review, 21 Dec 2026).
      const already = new Set(
        (
          await db
            .selectFrom('store_managers')
            .select('user_id')
            .where('store_id', '=', params.id)
            .execute()
        ).map((m) => m.user_id),
      );
      for (const id of userIds.filter((x) => !already.has(x))) {
        const person = await db
          .selectFrom('users')
          .select('id')
          .where('id', '=', id)
          .where('status', 'in', ['active', 'invited'])
          .executeTakeFirst();
        if (!person || !(await effectivePermissions(db, id, now)).has('stores.manage'))
          throw invalid(
            'userIds',
            'Only a Stores Manager, or a professor you have allowed to keep stores, can be given a store.',
          );
      }
      return db.transaction().execute(async (trx) => {
        const store = await trx
          .selectFrom('stores')
          .select('id')
          .where('id', '=', params.id)
          .forUpdate()
          .executeTakeFirst();
        if (!store) throw notFound();
        const before = await trx
          .selectFrom('store_managers')
          .select('user_id')
          .where('store_id', '=', store.id)
          .execute();
        const was = body.was && new Set(body.was);
        if (was && (was.size !== before.length || before.some((b) => !was.has(b.user_id))))
          throw new HttpError(
            409,
            'stale',
            'Someone else changed who keeps this store while you had it open. Save again to put your list in its place, or close it and open it again to see theirs.',
          );
        await trx.deleteFrom('store_managers').where('store_id', '=', store.id).execute();
        if (userIds.length > 0)
          await trx
            .insertInto('store_managers')
            .values(userIds.map((id) => ({ store_id: store.id, user_id: id, added_by: user.id })))
            .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'store.managers_changed',
          entityType: 'store',
          entityId: store.id,
          before: { userIds: before.map((b) => b.user_id).toSorted() },
          after: { userIds: userIds.toSorted() },
          requestId: req.id,
        });
        return { ok: true as const };
      });
    },
  });

  // Which store a lab's practicals draw from; null, the college's default store.
  router.guarded({
    method: 'PUT',
    url: '/api/labs/:id/store',
    permission: 'settings.manage',
    params: IdParams,
    body: z.object({ storeId: z.uuid().nullable() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
        const lab = await trx
          .selectFrom('labs')
          .select(['id', 'store_id'])
          .where('id', '=', params.id)
          .forUpdate()
          .executeTakeFirst();
        if (!lab) throw new HttpError(404, 'not_found', 'There is no such lab.');
        if (body.storeId !== null) {
          // Held until this change commits, so the store cannot be archived under it (review).
          const store = await trx
            .selectFrom('stores')
            .select(['id', 'is_default'])
            .where('id', '=', body.storeId)
            .where('status', '=', ITEM_STATUS.active)
            .forShare()
            .executeTakeFirst();
          if (!store) throw invalid('storeId', 'Choose a store that is in use.');
        }
        await trx
          .updateTable('labs')
          .set({ store_id: body.storeId })
          .where('id', '=', lab.id)
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'lab.store_changed',
          entityType: 'lab',
          entityId: lab.id,
          before: { storeId: lab.store_id },
          after: { storeId: body.storeId },
          requestId: req.id,
        });
        return { ok: true as const };
      }),
  });
}
