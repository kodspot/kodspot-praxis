// Announcements and web push (J10, ADR-0019). The principal publishes to everyone, one role or one
// batch. Publishing copies the announcement into each recipient's inbox in the same transaction,
// so the inbox is the record of who got it and who read it, and queues a push to their browsers.
// No one outside the audience gets a copy, and only the principal can fetch an announcement itself.
import {
  inTransaction,
  isP256Point,
  QUEUES,
  sql,
  writeAudit,
  type Db,
  type Queue,
} from '@praxis/db';
import { isPushEndpoint, USER_STATUS } from '@praxis/shared';
import { z } from 'zod';
import { alreadySaved, HttpError, type Router } from '../routes.ts';

const IdParams = z.object({ id: z.uuid() });
const LIST_CAP = 100;
const SUBSCRIPTIONS_PER_PERSON = 5;

const notFound = () => new HttpError(404, 'not_found', 'There is no such announcement.');

const Audience = z.discriminatedUnion('type', [
  z.object({ type: z.literal('everyone') }),
  z.object({ type: z.literal('role'), roleId: z.uuid() }),
  z.object({ type: z.literal('batch'), batchId: z.uuid() }),
]);
type Audience = z.infer<typeof Audience>;

const AnnouncementView = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  audience: z.object({ type: z.string(), name: z.string().nullable() }),
  publishedAt: z.string(),
  recipients: z.number(),
  read: z.number(),
});

/** The people an announcement reaches: invited or active, never its author. */
function audienceOf(db: Db, audience: Audience, authorId: string) {
  return db
    .selectFrom('users as u')
    .where('u.status', 'in', [USER_STATUS.invited, USER_STATUS.active])
    .where('u.id', '!=', authorId)
    .$if(audience.type === 'role', (q) =>
      q.where((eb) =>
        eb.exists(
          eb
            .selectFrom('user_roles as r')
            .select('r.id')
            .whereRef('r.user_id', '=', 'u.id')
            .where('r.role_id', '=', audience.type === 'role' ? audience.roleId : '')
            .where((w) =>
              w.or([w('r.valid_until', 'is', null), w('r.valid_until', '>', new Date())]),
            ),
        ),
      ),
    )
    .$if(audience.type === 'batch', (q) =>
      q.where((eb) =>
        eb.exists(
          eb
            .selectFrom('batch_members as m')
            .select('m.id')
            .whereRef('m.user_id', '=', 'u.id')
            .where('m.batch_id', '=', audience.type === 'batch' ? audience.batchId : '')
            .where('m.left_on', 'is', null),
        ),
      ),
    );
}

/** Announcements with their audience's name and read counts, newest first. */
function announcements(db: Db) {
  return db
    .selectFrom('announcements as a')
    .leftJoin('roles as r', 'r.id', 'a.audience_role_id')
    .leftJoin('batches as b', 'b.id', 'a.audience_batch_id')
    .select((eb) => [
      'a.id',
      'a.title',
      'a.body',
      'a.audience_type',
      'a.published_at',
      eb.fn.coalesce('r.name', 'b.name').as('audience_name'),
      eb
        .selectFrom('notifications as n')
        .select((c) => c.fn.countAll<string>().as('n'))
        .whereRef('n.source_announcement_id', '=', 'a.id')
        .as('recipients'),
      eb
        .selectFrom('notifications as n')
        .select((c) => c.fn.countAll<string>().as('n'))
        .whereRef('n.source_announcement_id', '=', 'a.id')
        .where('n.read_at', 'is not', null)
        .as('read'),
    ])
    .orderBy('a.published_at', 'desc')
    .orderBy('a.id', 'desc');
}

function view(row: {
  id: string;
  title: string;
  body: string;
  audience_type: string;
  published_at: Date;
  audience_name: string | null;
  recipients: string | null;
  read: string | null;
}): z.input<typeof AnnouncementView> {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    audience: { type: row.audience_type, name: row.audience_name },
    publishedAt: row.published_at.toISOString(),
    recipients: Number(row.recipients ?? 0),
    read: Number(row.read ?? 0),
  };
}

export function registerAnnouncements(
  router: Router,
  db: Db,
  queue: Queue,
  vapidPublicKey: string | null,
): void {
  // Who the principal can address: the college's roles and its active batches.
  router.guarded({
    method: 'GET',
    url: '/api/announcements/audiences',
    permission: 'announcements.publish',
    response: z.object({
      roles: z.array(z.object({ id: z.string(), name: z.string() })),
      batches: z.array(z.object({ id: z.string(), name: z.string() })),
    }),
    handler: async () => {
      const [roles, batches] = await Promise.all([
        db.selectFrom('roles').select(['id', 'name']).orderBy('name').execute(),
        db
          .selectFrom('batches')
          .select(['id', 'name'])
          .where('status', '=', 'active')
          .orderBy('name')
          .execute(),
      ]);
      return { roles, batches };
    },
  });

  // Publishes (J10.1, J10.2): the announcement, a copy in every recipient's inbox, and the push.
  router.guarded({
    method: 'POST',
    url: '/api/announcements',
    permission: 'announcements.publish',
    rateLimit: { max: 20, timeWindow: '1 hour', per: 'session' },
    body: z.object({
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().min(1).max(2000),
      audience: Audience,
      /** Made when the form opens: sent again after a lost answer, it is published once (A77). */
      clientId: z.uuid().optional(),
    }),
    response: AnnouncementView,
    handler: async ({ user, body, req }) => {
      const id = await db.transaction().execute(async (trx) => {
        // A role or batch of this college: RLS hides any other, so a stranger's id is not found.
        if (body.audience.type === 'role') {
          const role = await trx
            .selectFrom('roles')
            .select('id')
            .where('id', '=', body.audience.roleId)
            .executeTakeFirst();
          if (!role) throw new HttpError(400, 'invalid_request', 'There is no such role.');
        }
        if (body.audience.type === 'batch') {
          const batch = await trx
            .selectFrom('batches')
            .select('id')
            .where('id', '=', body.audience.batchId)
            .where('status', '=', 'active')
            .executeTakeFirst();
          if (!batch) throw new HttpError(400, 'invalid_request', 'There is no such batch.');
        }
        const row = await trx
          .insertInto('announcements')
          .values({
            ...(body.clientId ? { id: body.clientId } : {}),
            author_id: user.id,
            title: body.title,
            body: body.body,
            audience_type: body.audience.type,
            audience_role_id: body.audience.type === 'role' ? body.audience.roleId : null,
            audience_batch_id: body.audience.type === 'batch' ? body.audience.batchId : null,
          })
          // Any unique key: (id) and (tenant_id, id) both hold a copy sent at the same instant.
          .onConflict((oc) => oc.doNothing())
          .returning('id')
          .executeTakeFirst();
        if (!row) {
          const sent = await trx
            .selectFrom('announcements')
            .select('id')
            .where('id', '=', body.clientId ?? null)
            .where('author_id', '=', user.id)
            .where('title', '=', body.title)
            .where('body', '=', body.body)
            .where('audience_type', '=', body.audience.type)
            .where(
              sql<boolean>`coalesce(audience_role_id, audience_batch_id) is not distinct from ${
                body.audience.type === 'role'
                  ? body.audience.roleId
                  : body.audience.type === 'batch'
                    ? body.audience.batchId
                    : null
              }::uuid`,
            )
            .executeTakeFirst();
          if (!sent) throw alreadySaved();
          return sent.id;
        }
        const copies = await trx
          .insertInto('notifications')
          .columns(['user_id', 'type', 'title', 'body', 'source_announcement_id'])
          .expression(
            audienceOf(trx, body.audience, user.id).select([
              'u.id',
              sql<string>`'announcement'`.as('type'),
              sql<string>`${body.title}::text`.as('title'),
              sql<string>`${body.body}::text`.as('body'),
              sql<string>`${row.id}::uuid`.as('source_announcement_id'),
            ]),
          )
          .executeTakeFirst();
        if (Number(copies.numInsertedOrUpdatedRows ?? 0n) > 0)
          await queue.send(
            QUEUES.push,
            { tenantId: user.tenantId, announcementId: row.id },
            { db: inTransaction(trx) },
          );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'announcement.published',
          entityType: 'announcement',
          entityId: row.id,
          after: {
            title: body.title,
            audience: body.audience,
            recipients: Number(copies.numInsertedOrUpdatedRows ?? 0n),
          },
          requestId: req.id,
        });
        return row.id;
      });
      return view(await announcements(db).where('a.id', '=', id).executeTakeFirstOrThrow());
    },
  });

  // The principal's announcements, newest first, with how many have read each (J10.3).
  router.guarded({
    method: 'GET',
    url: '/api/announcements',
    permission: 'announcements.publish',
    response: z.object({ items: z.array(AnnouncementView), capped: z.boolean() }),
    // shortcut: the newest 100, and the screen says when there are more; a cursor like the
    // inbox's when a college needs older ones here.
    handler: async () => {
      const rows = await announcements(db)
        .limit(LIST_CAP + 1)
        .execute();
      return { items: rows.slice(0, LIST_CAP).map(view), capped: rows.length > LIST_CAP };
    },
  });

  // One announcement and who has read it (J10.3). Only for the principal (J10.5): everyone else
  // has their copy in their inbox and nothing more.
  router.guarded({
    method: 'GET',
    url: '/api/announcements/:id',
    permission: 'announcements.publish',
    params: IdParams,
    response: AnnouncementView.extend({
      readers: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          role: z.string().nullable(),
          readAt: z.string().nullable(),
        }),
      ),
    }),
    handler: async ({ params }) => {
      const row = await announcements(db).where('a.id', '=', params.id).executeTakeFirst();
      if (!row) throw notFound();
      const readers = await db
        .selectFrom('notifications as n')
        .innerJoin('users as u', 'u.id', 'n.user_id')
        .select((eb) => [
          'u.id',
          'u.name',
          'n.read_at',
          eb
            .selectFrom('user_roles as ur')
            .innerJoin('roles as r', 'r.id', 'ur.role_id')
            .select('r.name')
            .whereRef('ur.user_id', '=', 'u.id')
            .orderBy('r.name')
            .limit(1)
            .as('role'),
        ])
        .where('n.source_announcement_id', '=', row.id)
        .orderBy(sql`n.read_at is null`)
        .orderBy('u.name')
        .execute();
      return {
        ...view(row),
        readers: readers.map((r) => ({
          id: r.id,
          name: r.name,
          role: r.role,
          readAt: r.read_at?.toISOString() ?? null,
        })),
      };
    },
  });

  // The key browsers subscribe with; null when push is not set up here (ADR-0019).
  router.guarded({
    method: 'GET',
    url: '/api/push/key',
    permission: 'profile.read',
    response: z.object({ publicKey: z.string().nullable() }),
    handler: async () => ({ publicKey: vapidPublicKey }),
  });

  // This browser's push subscription, for the signed-in person and this sign-in only (J10.2, J10.4).
  // A browser belongs to the last person to subscribe on it; a person keeps their newest few.
  router.guarded({
    method: 'POST',
    url: '/api/push/subscriptions',
    permission: 'profile.read',
    rateLimit: { max: 20, timeWindow: '1 hour', per: 'session' },
    body: z.object({
      // One of the browsers' own push services only: never an address of the user's choosing.
      endpoint: z.string().max(1000).refine(isPushEndpoint),
      keys: z.object({
        // A point on P-256, or no push could be encrypted for it.
        p256dh: z
          .string()
          .regex(/^[A-Za-z0-9_-]{87}$/)
          .refine(isP256Point),
        auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
      }),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, body }) => {
      if (!vapidPublicKey)
        throw new HttpError(503, 'push_off', 'Notifications are not set up yet.');
      await db.transaction().execute(async (trx) => {
        // The browser is this person's now, for this sign-in; two at once cannot both insert.
        const mine = {
          user_id: user.id,
          session_id: user.sessionId,
          p256dh: body.keys.p256dh,
          auth: body.keys.auth,
        };
        await trx
          .insertInto('push_subscriptions')
          .values({ ...mine, endpoint: body.endpoint })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'endpoint']).doUpdateSet({ ...mine, created_at: new Date() }),
          )
          .execute();
        // Each browser a person uses makes one; old phones beyond the newest few are let go.
        await trx
          .deleteFrom('push_subscriptions')
          .where('user_id', '=', user.id)
          .where((eb) =>
            eb(
              'id',
              'not in',
              eb
                .selectFrom('push_subscriptions')
                .select('id')
                .where('user_id', '=', user.id)
                .orderBy('created_at', 'desc')
                .orderBy('id', 'desc')
                .limit(SUBSCRIPTIONS_PER_PERSON),
            ),
          )
          .execute();
      });
      return { ok: true as const };
    },
  });

  // Ends this browser's subscription: notifications turned off, or signing out.
  router.guarded({
    method: 'POST',
    url: '/api/push/subscriptions/remove',
    permission: 'profile.read',
    body: z.object({ endpoint: z.string().max(1000) }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, body }) => {
      await db
        .deleteFrom('push_subscriptions')
        .where('endpoint', '=', body.endpoint)
        .where('user_id', '=', user.id)
        .execute();
      return { ok: true as const };
    },
  });
}
