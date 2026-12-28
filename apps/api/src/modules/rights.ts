// Rights requests (PRIVACY.md section 6): a person asks to see, correct or erase their data, or
// raises a grievance, and follows it; the principal answers within 90 days, or raises one on a
// person's behalf (say, for a parent). Every step is audited and in the status history. Neither the
// audit log nor an inbox entry holds what the person wrote, or their name.
import {
  inTransaction,
  QUEUES,
  recordStatus,
  sql,
  tellRightsManagers,
  writeAudit,
  type Db,
  type Queue,
} from '@praxis/db';
import type { Storage } from '@praxis/storage';
import { RIGHTS_STATUS, RIGHTS_TYPES, USER_STATUS, type RightsType } from '@praxis/shared';
import { z } from 'zod';
import { HttpError, requireRecentCheck, type Router } from '../routes.ts';

/** Matches STUCK_MS in apps/worker/src/bundle.ts: a bundle job lost after half an hour. */
const BUNDLE_STUCK_MS = 30 * 60_000;

/** Rule 14(3): a request is answered within 90 days. */
export const ANSWER_DAYS = 90;
/**
 * Requests one person may raise in a day, however often they sign in (audit A88): each starts a
 * 90-day clock and tells the principal. Not for the principal recording requests made on paper.
 */
const RAISED_PER_DAY = 10;
/** The principal's list: open requests first; at most this many, and it says when there are more. */
const LIST_CAP = 200;

const IdParams = z.object({ id: z.uuid() });

const TYPE_WORD: Record<RightsType, string> = {
  access: 'access request',
  correction: 'correction request',
  erasure: 'erasure request',
  grievance: 'grievance',
};

const STATUS_WORD = {
  in_progress: 'is being handled',
  resolved: 'is answered',
  rejected: 'was turned down',
} as const;

const day = (date: Date) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(date);

const RightsView = z.object({
  id: z.string(),
  type: z.enum(RIGHTS_TYPES),
  details: z.string(),
  status: z.enum([
    RIGHTS_STATUS.open,
    RIGHTS_STATUS.inProgress,
    RIGHTS_STATUS.resolved,
    RIGHTS_STATUS.rejected,
  ]),
  person: z.object({ id: z.string(), name: z.string() }),
  /** Raised by the principal for the person, not by the person. */
  onBehalf: z.boolean(),
  dueAt: z.string(),
  createdAt: z.string(),
  resolution: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  /** The data bundle answering an access request: being made, ready (until when), or not. */
  bundle: z
    .object({
      status: z.enum(['pending', 'ready', 'failed', 'expired']),
      expiresAt: z.string().nullable(),
    })
    .nullable(),
});

const BUNDLE_STATES = ['pending', 'ready', 'failed', 'expired'] as const;
const bundleGone = () =>
  new HttpError(410, 'expired', 'This bundle has expired. Ask for a new one.');

export function registerRights(
  router: Router,
  db: Db,
  queue: Queue,
  storage: Storage | undefined,
): void {
  router.guarded({
    method: 'GET',
    url: '/api/rights',
    permission: 'rights.raise',
    /** `mine`: only one's own, as the privacy screen shows them, the principal's too. */
    query: z.object({ mine: z.literal('true').optional() }),
    response: z.object({ items: z.array(RightsView), capped: z.boolean() }),
    handler: async ({ user, query }) => {
      let rows = db
        .selectFrom('rights_requests as rr')
        .innerJoin('users as u', (join) =>
          join.onRef('u.id', '=', 'rr.user_id').onRef('u.tenant_id', '=', 'rr.tenant_id'),
        )
        .select([
          'rr.id',
          'rr.type',
          'rr.details',
          'rr.status',
          'rr.user_id',
          'rr.raised_by',
          'rr.due_at',
          'rr.created_at',
          'rr.resolution',
          'rr.resolved_at',
          'rr.bundle_status',
          'rr.bundle_expires_at',
          'u.name',
        ]);
      // The principal answers everyone's, open ones first by date; anyone else sees their own.
      rows =
        user.permissions.has('rights.manage') && !query.mine
          ? rows
              .orderBy((eb) =>
                eb
                  .case()
                  .when('rr.status', 'in', [RIGHTS_STATUS.open, RIGHTS_STATUS.inProgress])
                  .then(0)
                  .else(1)
                  .end(),
              )
              .orderBy('rr.due_at')
          : rows.where('rr.user_id', '=', user.id).orderBy('rr.created_at', 'desc');
      const found = await rows
        .orderBy('rr.id')
        .limit(LIST_CAP + 1)
        .execute();
      return {
        items: found.slice(0, LIST_CAP).map((r) => ({
          id: r.id,
          type: z.enum(RIGHTS_TYPES).parse(r.type),
          details: r.details,
          status: z
            .enum([
              RIGHTS_STATUS.open,
              RIGHTS_STATUS.inProgress,
              RIGHTS_STATUS.resolved,
              RIGHTS_STATUS.rejected,
            ])
            .parse(r.status),
          person: { id: r.user_id, name: r.name },
          onBehalf: r.raised_by !== r.user_id,
          dueAt: r.due_at.toISOString(),
          createdAt: r.created_at.toISOString(),
          resolution: r.resolution,
          resolvedAt: r.resolved_at?.toISOString() ?? null,
          bundle: r.bundle_status
            ? {
                status: z.enum(BUNDLE_STATES).parse(r.bundle_status),
                expiresAt: r.bundle_expires_at?.toISOString() ?? null,
              }
            : null,
        })),
        capped: found.length > LIST_CAP,
      };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/rights',
    permission: 'rights.raise',
    rateLimit: { max: 10, timeWindow: '1 hour', per: 'session' },
    body: z.object({
      type: z.enum(RIGHTS_TYPES),
      details: z.string().trim().min(10).max(2000),
      /** Only the principal raises for someone else. */
      personId: z.uuid().optional(),
    }),
    response: z.object({ id: z.string(), dueAt: z.string() }),
    handler: async ({ user, body, req }) => {
      const personId = body.personId ?? user.id;
      if (personId !== user.id && !user.permissions.has('rights.manage')) {
        throw new HttpError(403, 'forbidden', 'Only the principal raises a request for someone.');
      }
      const person = await db
        .selectFrom('users')
        .select('status')
        .where('id', '=', personId)
        .executeTakeFirst();
      if (!person || person.status === USER_STATUS.erased) {
        throw new HttpError(404, 'not_found', 'There is no such person.');
      }
      const dueAt = new Date(Date.now() + ANSWER_DAYS * 86_400_000);
      const id = await db.transaction().execute(async (trx) => {
        if (!user.permissions.has('rights.manage')) {
          await sql`select pg_advisory_xact_lock(hashtextextended(${`rights:${user.id}`}, 0))`.execute(
            trx,
          );
          const { recent } = await trx
            .selectFrom('rights_requests')
            .select((eb) => eb.fn.countAll<string>().as('recent'))
            .where('raised_by', '=', user.id)
            .where('created_at', '>', sql<Date>`now() - interval '1 day'`)
            .executeTakeFirstOrThrow();
          if (Number(recent) >= RAISED_PER_DAY)
            throw new HttpError(
              429,
              'rate_limited',
              'You have raised several requests today. Your college will answer them; try again tomorrow.',
            );
        }
        const made = await trx
          .insertInto('rights_requests')
          .values({
            user_id: personId,
            raised_by: user.id,
            type: body.type,
            details: body.details,
            due_at: dueAt,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await recordStatus(trx, {
          entityType: 'rights_request',
          entityId: made.id,
          from: null,
          to: RIGHTS_STATUS.open,
          actorId: user.id,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'rights.raised',
          entityType: 'rights_request',
          entityId: made.id,
          after: { type: body.type, personId, onBehalf: personId !== user.id },
          requestId: req.id,
        });
        await tellRightsManagers(
          trx,
          {
            type: 'rights_raised',
            title: `A new ${TYPE_WORD[body.type]}`,
            body: `Answer it by ${day(dueAt)}.`,
          },
          user.id,
        );
        return made.id;
      });
      return { id, dueAt: dueAt.toISOString() };
    },
  });

  // The answer to an access request: the worker makes the bundle (apps/worker/src/bundle.ts). A
  // data export, so it needs a passkey or code check from the last 10 minutes (SECURITY.md 2).
  router.guarded({
    method: 'POST',
    url: '/api/rights/:id/bundle',
    permission: 'rights.manage',
    recentCheck: true,
    rateLimit: { max: 10, timeWindow: '1 hour', per: 'session' },
    params: IdParams,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      if (!storage)
        throw new HttpError(503, 'storage_unavailable', 'Files are not set up on this server yet.');
      await db.transaction().execute(async (trx) => {
        const request = await trx
          .selectFrom('rights_requests')
          .select(['type', 'status', 'bundle_status', 'updated_at'])
          .where('id', '=', params.id)
          .forUpdate()
          .executeTakeFirst();
        if (!request) throw new HttpError(404, 'not_found', 'There is no such request.');
        if (request.type !== 'access')
          throw new HttpError(
            409,
            'not_access',
            'Only an access request is answered with a bundle.',
          );
        // One made again after a photo was taken down can fail once the request is answered: the
        // person is still owed it.
        const owed =
          request.status === RIGHTS_STATUS.resolved && request.bundle_status === 'failed';
        if (
          !owed &&
          (request.status === RIGHTS_STATUS.resolved || request.status === RIGHTS_STATUS.rejected)
        )
          throw new HttpError(409, 'closed', 'This request is already answered.');
        // Being made, unless its job was lost (half an hour without an answer): ask again.
        const making =
          request.bundle_status === 'pending' &&
          request.updated_at.getTime() > Date.now() - BUNDLE_STUCK_MS;
        if (making || request.bundle_status === 'ready')
          throw new HttpError(
            409,
            'bundle_exists',
            request.bundle_status === 'ready'
              ? 'A bundle is ready. A new one can be made when it expires.'
              : 'The bundle is being made.',
          );
        await trx
          .updateTable('rights_requests')
          .set({ bundle_status: 'pending' })
          .where('id', '=', params.id)
          .execute();
        await queue.send(
          QUEUES.bundle,
          { tenantId: user.tenantId, requestId: params.id },
          { db: inTransaction(trx) },
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'rights.bundle_requested',
          entityType: 'rights_request',
          entityId: params.id,
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  // The bundle, to the person it is about or the principal. Each download is audited.
  router.guarded({
    method: 'GET',
    url: '/api/rights/:id/bundle',
    permission: 'rights.raise',
    params: IdParams,
    handler: async ({ user, params, reply, req }) => {
      if (!storage)
        throw new HttpError(503, 'storage_unavailable', 'Files are not set up on this server yet.');
      const row = await db
        .selectFrom('rights_requests as r')
        .innerJoin('media as m', (join) =>
          join.onRef('m.id', '=', 'r.bundle_media_id').onRef('m.tenant_id', '=', 'r.tenant_id'),
        )
        .select(['r.user_id', 'r.bundle_expires_at', 'm.object_key'])
        .where('r.id', '=', params.id)
        .where('r.bundle_status', '=', 'ready')
        .executeTakeFirst();
      // Someone else's: as if it were not there.
      if (!row || (row.user_id !== user.id && !user.permissions.has('rights.manage')))
        throw new HttpError(404, 'not_found', 'There is no bundle to download.');
      // The principal taking someone else's data out: a data export, so a fresh check.
      if (row.user_id !== user.id) requireRecentCheck(user);
      if (!row.bundle_expires_at || row.bundle_expires_at <= new Date()) throw bundleGone();
      // Sent as it is read: a bundle can be hundreds of MB (audit A32).
      const file = await storage.stream(row.object_key);
      if (!file) throw bundleGone();
      await writeAudit(db, {
        actorId: user.id,
        action: 'rights.bundle_downloaded',
        entityType: 'rights_request',
        entityId: params.id,
        requestId: req.id,
      }).catch((error: unknown) => {
        file.body.destroy();
        throw error;
      });
      return reply
        .header('content-type', 'application/zip')
        .header('content-length', file.size)
        .header('content-disposition', 'attachment; filename="praxis-my-data.zip"')
        .header('cache-control', 'private, no-store')
        .send(file.body);
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/rights/:id/status',
    permission: 'rights.manage',
    params: IdParams,
    body: z
      .object({
        status: z.enum([RIGHTS_STATUS.inProgress, RIGHTS_STATUS.resolved, RIGHTS_STATUS.rejected]),
        resolution: z.string().trim().min(3).max(2000).optional(),
      })
      .refine((b) => b.status === RIGHTS_STATUS.inProgress || b.resolution !== undefined, {
        path: ['resolution'],
        message: 'Say what was done, or why not.',
      }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      await db.transaction().execute(async (trx) => {
        const current = await trx
          .selectFrom('rights_requests')
          .select(['status', 'user_id', 'type'])
          .where('id', '=', params.id)
          .forUpdate()
          .executeTakeFirst();
        if (!current) throw new HttpError(404, 'not_found', 'There is no such request.');
        if (
          current.status === RIGHTS_STATUS.resolved ||
          current.status === RIGHTS_STATUS.rejected
        ) {
          throw new HttpError(409, 'closed', 'This request is already answered.');
        }
        if (current.status === body.status) {
          throw new HttpError(409, 'unchanged', 'The request already has this status.');
        }
        const closing = body.status !== RIGHTS_STATUS.inProgress;
        const now = new Date();
        await trx
          .updateTable('rights_requests')
          .set({
            status: body.status,
            handled_by: user.id,
            updated_at: now,
            ...(closing ? { resolution: body.resolution ?? null, resolved_at: now } : {}),
          })
          .where('id', '=', params.id)
          .execute();
        await recordStatus(trx, {
          entityType: 'rights_request',
          entityId: params.id,
          from: current.status,
          to: body.status,
          actorId: user.id,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'rights.status_changed',
          entityType: 'rights_request',
          entityId: params.id,
          before: { status: current.status },
          after: { status: body.status },
          requestId: req.id,
        });
        // The person follows it in their inbox, unless they were erased since.
        const person = await trx
          .selectFrom('users')
          .select('status')
          .where('id', '=', current.user_id)
          .executeTakeFirst();
        if (person && person.status !== USER_STATUS.erased) {
          const type = z.enum(RIGHTS_TYPES).parse(current.type);
          await trx
            .insertInto('notifications')
            .values({
              user_id: current.user_id,
              type: 'rights_updated',
              title: `Your ${TYPE_WORD[type]} ${STATUS_WORD[body.status]}`,
              body: closing
                ? 'See the answer under Privacy.'
                : 'You will hear when it is answered.',
              link: '/privacy',
            })
            .execute();
        }
      });
      return { ok: true as const };
    },
  });
}
