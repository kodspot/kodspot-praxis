// Changing a student's attendance phone (Kishan, 15 Dec 2026). A student on a new phone asks from
// it; the request holds that phone's public key. The principal and the professors of the student's
// batches hear of it in their inbox, by push too, and any one of them approves it: the old phone
// is released and the one that asked is set up, in one step. Or declines it. All audited.
import { createPublicKey } from 'node:crypto';
import { inTransaction, QUEUES, sql, writeAudit, type Db, type Queue } from '@praxis/db';
import type { RequestUser } from '@praxis/shared';
import { z } from 'zod';
import { HttpError, uniqueOr409, type Router } from '../routes.ts';
import { closePhoneRequest, mayManagePhone, PublicKey, thumbprint } from './attendance.ts';

const LINK = '/phone-requests';
const Ok = z.object({ ok: z.literal(true) });
const notFound = () => new HttpError(404, 'not_found', 'There is no such request.');

/** Inbox entries for these people, pushed in the same transaction's job. */
async function tell(
  trx: Db,
  queue: Queue,
  tenantId: string,
  userIds: string[],
  entry: {
    type: 'device_change_requested' | 'device_change_decided';
    title: string;
    body: string;
    link: string;
  },
) {
  if (userIds.length === 0) return;
  const rows = await trx
    .insertInto('notifications')
    .values(userIds.map((userId) => ({ user_id: userId, ...entry })))
    .returning('id')
    .execute();
  await queue.send(
    QUEUES.push,
    { tenantId, notificationIds: rows.map((r) => r.id) },
    { db: inTransaction(trx) },
  );
}

/** Who may answer: the college's principals and the professors of the student's batches now. */
async function approvers(db: Db, studentId: string): Promise<string[]> {
  const [principals, teachers] = await Promise.all([
    db
      .selectFrom('user_roles as ur')
      .innerJoin('roles as r', 'r.id', 'ur.role_id')
      .innerJoin('users as u', 'u.id', 'ur.user_id')
      .select('u.id')
      .where('r.key', '=', 'principal')
      .where('u.status', '=', 'active')
      .where((eb) =>
        eb.or([eb('ur.valid_until', 'is', null), eb('ur.valid_until', '>', new Date())]),
      )
      .execute(),
    db
      .selectFrom('batch_members as s')
      .innerJoin('batch_members as f', 'f.batch_id', 's.batch_id')
      .innerJoin('users as u', 'u.id', 'f.user_id')
      .select('u.id')
      .where('s.user_id', '=', studentId)
      .where('s.member_kind', '=', 'student')
      .where('s.left_on', 'is', null)
      .where('f.member_kind', '=', 'faculty')
      .where('f.left_on', 'is', null)
      .where('u.status', '=', 'active')
      .execute(),
  ]);
  return [...new Set([...principals, ...teachers].map((x) => x.id))];
}

/** Requests a student may send in an hour, however often they sign in (audit A88). */
const REQUESTS_PER_HOUR = 5;

const RequestView = z.object({
  id: z.string(),
  student: z.object({
    id: z.string(),
    name: z.string(),
    urn: z.string().nullable(),
    batch: z.string().nullable(),
  }),
  requestedAt: z.string(),
});

export function registerPhones(router: Router, db: Db, queue: Queue): void {
  // From the new phone: asks to use it. A newer request replaces an open one.
  router.guarded({
    method: 'POST',
    url: '/api/attendance/device/change-request',
    permission: 'attendance.scan',
    rateLimit: { max: 5, timeWindow: '1 hour', per: 'session' },
    body: z.object({ publicKey: PublicKey }),
    response: Ok,
    handler: async ({ user, body, req }) => {
      try {
        createPublicKey({ key: body.publicKey, format: 'jwk' });
      } catch {
        throw new HttpError(400, 'invalid_request', 'This is not a usable key.');
      }
      const print = thumbprint(body.publicKey);
      await db.transaction().execute(async (trx) => {
        // Counted per person under a lock: the route's own limit is per session only.
        await sql`select pg_advisory_xact_lock(hashtextextended(${`phone-request:${user.id}`}, 0))`.execute(
          trx,
        );
        const { recent } = await trx
          .selectFrom('device_change_requests')
          .select((eb) => eb.fn.countAll<string>().as('recent'))
          .where('user_id', '=', user.id)
          .where('requested_at', '>', sql<Date>`now() - interval '1 hour'`)
          .executeTakeFirstOrThrow();
        if (Number(recent) >= REQUESTS_PER_HOUR)
          throw new HttpError(
            429,
            'rate_limited',
            'You have asked several times this hour. Wait for an answer, or try again later.',
          );
        const devices = await trx
          .selectFrom('user_devices')
          .select(['user_id', 'key_thumbprint'])
          .where('revoked_at', 'is', null)
          .where((eb) => eb.or([eb('user_id', '=', user.id), eb('key_thumbprint', '=', print)]))
          .execute();
        if (!devices.some((d) => d.user_id === user.id))
          throw new HttpError(
            409,
            'not_bound',
            'You have no phone set up: set this one up instead.',
          );
        if (devices.some((d) => d.key_thumbprint === print))
          throw new HttpError(
            409,
            'device_taken',
            devices.some((d) => d.user_id === user.id && d.key_thumbprint === print)
              ? 'This phone is already the one set up.'
              : 'This phone is set up for another student.',
          );
        // An open request is replaced, and the notices about it are answered (audit A88).
        await closePhoneRequest(trx, user.id);
        const row = await uniqueOr409(
          trx
            .insertInto('device_change_requests')
            .values({
              user_id: user.id,
              public_key: JSON.stringify(body.publicKey),
              key_thumbprint: print,
            })
            .returning('id')
            .executeTakeFirstOrThrow(),
          'Your request is already on its way.',
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'device.change_requested',
          entityType: 'device_change_request',
          entityId: row.id,
          requestId: req.id,
        });
        // Neither the push nor the inbox entry names the student: staff inboxes outlive an
        // erasure. The Phone requests page names them from a live lookup.
        await tell(trx, queue, user.tenantId, await approvers(trx, user.id), {
          type: 'device_change_requested',
          title: 'A student asks to change their attendance phone',
          body: 'A student asks to mark attendance from a new phone. Open to see who, and approve or decline.',
          link: `${LINK}/${row.id}`,
        });
      });
      return { ok: true as const };
    },
  });

  // The open requests this person may answer.
  router.guarded({
    method: 'GET',
    url: '/api/attendance/device/requests',
    permission: 'attendance.manage',
    response: z.array(RequestView),
    handler: async ({ user }) => {
      const rows = await db
        .selectFrom('device_change_requests as r')
        .innerJoin('users as u', 'u.id', 'r.user_id')
        .leftJoin('batch_members as m', (join) =>
          join
            .onRef('m.user_id', '=', 'r.user_id')
            .on('m.member_kind', '=', 'student')
            .on('m.left_on', 'is', null),
        )
        .leftJoin('batches as b', 'b.id', 'm.batch_id')
        .select(['r.id', 'r.requested_at', 'u.id as userId', 'u.name', 'u.urn', 'b.name as batch'])
        .where('r.status', '=', 'pending')
        .orderBy('r.requested_at')
        .limit(200)
        .execute();
      const mine = [];
      for (const r of rows)
        if (await mayManagePhone(db, user, r.userId))
          mine.push({
            id: r.id,
            student: { id: r.userId, name: r.name, urn: r.urn, batch: r.batch },
            requestedAt: r.requested_at.toISOString(),
          });
      // One row per request, though a student were in two batches.
      return [...new Map(mine.map((x) => [x.id, x])).values()];
    },
  });

  const decide = async (
    user: RequestUser,
    id: string,
    approve: boolean,
    reason: string | undefined,
    requestId: string,
  ) =>
    db.transaction().execute(async (trx) => {
      const request = await trx
        .selectFrom('device_change_requests')
        .select(['id', 'user_id', 'public_key', 'key_thumbprint'])
        .where('id', '=', id)
        .where('status', '=', 'pending')
        .forUpdate()
        .executeTakeFirst();
      if (!request || !(await mayManagePhone(trx, user, request.user_id))) throw notFound();
      if (approve) {
        const taken = await trx
          .selectFrom('user_devices')
          .select('user_id')
          .where('key_thumbprint', '=', request.key_thumbprint)
          .where('revoked_at', 'is', null)
          .executeTakeFirst();
        if (taken && taken.user_id !== request.user_id)
          throw new HttpError(409, 'device_taken', 'That phone is now set up for another student.');
        const released = taken
          ? []
          : await trx
              .updateTable('user_devices')
              .set({ revoked_at: new Date(), revoked_by: user.id })
              .where('user_id', '=', request.user_id)
              .where('revoked_at', 'is', null)
              .returning('id')
              .execute();
        // Already this student's phone (set up after a release): nothing to bind.
        const bound = taken
          ? undefined
          : await trx
              .insertInto('user_devices')
              .values({
                user_id: request.user_id,
                public_key: JSON.stringify(request.public_key),
                key_thumbprint: request.key_thumbprint,
              })
              .returning('id')
              .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'device.change_approved',
          entityType: 'device_change_request',
          entityId: id,
          after: { released: released.map((r) => r.id), bound: bound?.id ?? null },
          requestId,
        });
      } else {
        await writeAudit(trx, {
          actorId: user.id,
          action: 'device.change_declined',
          entityType: 'device_change_request',
          entityId: id,
          ...(reason ? { after: { reason } } : {}),
          requestId,
        });
      }
      await trx
        .updateTable('device_change_requests')
        .set({
          status: approve ? 'approved' : 'declined',
          decided_by: user.id,
          decided_at: new Date(),
        })
        .where('id', '=', id)
        .execute();
      // Everyone told of it sees it answered; the student hears the answer.
      await trx
        .updateTable('notifications')
        .set({ read_at: new Date() })
        .where('type', '=', 'device_change_requested')
        .where('link', '=', `${LINK}/${id}`)
        .where('read_at', 'is', null)
        .execute();
      await tell(trx, queue, user.tenantId, [request.user_id], {
        type: 'device_change_decided',
        title: approve
          ? 'Your new phone is set up for attendance'
          : 'Your request to change phone was declined',
        body: approve
          ? 'Scan from your new phone from now on. Your first week of scans is marked New phone.'
          : `${reason ? `${reason} ` : ''}Ask your professor if you need help.`,
        link: '/attendance',
      });
      return { ok: true as const };
    });

  router.guarded({
    method: 'POST',
    url: '/api/attendance/device/requests/:id/approve',
    permission: 'attendance.manage',
    params: z.object({ id: z.uuid() }),
    response: Ok,
    handler: ({ user, params, req }) => decide(user, params.id, true, undefined, req.id),
  });

  router.guarded({
    method: 'POST',
    url: '/api/attendance/device/requests/:id/decline',
    permission: 'attendance.manage',
    params: z.object({ id: z.uuid() }),
    body: z.object({ reason: z.string().trim().max(300).optional() }),
    response: Ok,
    handler: ({ user, params, body, req }) =>
      decide(user, params.id, false, body.reason || undefined, req.id),
  });
}
