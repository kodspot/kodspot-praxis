// Blocking and deleting people (J12). The principal blocks an account: every session of it ends at
// once and sign-in is refused (packages/auth refuses any status but invited and active); unblocking
// restores it, data untouched (J12.1). Deleting starts 15 days of grace: the person is emailed,
// cannot sign in, and the principal can undo it until the worker's nightly retention erases them
// (J12.2, J12.3). More than 5 people in one action needs a fresh passkey or code check and a typed
// confirmation (J12.4). Every action is audited and in the person's status history (J12.5).
import { clearAttemptsOf, endResetLinks } from '@praxis/auth';
import {
  inTransaction,
  QUEUES,
  recordStatus,
  sql,
  writeAudit,
  writeAudits,
  type AuditEntry,
  type Db,
  type Queue,
} from '@praxis/db';
import { USER_STATUS, type RequestUser } from '@praxis/shared';
import { z } from 'zod';
import { HttpError, requireRecentCheck, type Router } from '../routes.ts';

const GRACE_DAYS = 15;
const BULK_WITHOUT_CHECK = 5;
const IdParams = z.object({ id: z.uuid() });
const Reason = z.string().trim().min(3).max(500);
const notFound = () => new HttpError(404, 'not_found', 'There is no such person.');

/**
 * Whether this person is a principal now. Another principal's account is the operator's to block,
 * delete, sign out, give a new password or a new email (audit A56): a principal whose account was
 * taken over cannot lock out the other, and the college always keeps one (self is refused too).
 */
export async function isPrincipal(db: Db, userId: string): Promise<boolean> {
  const row = await db
    .selectFrom('user_roles')
    .innerJoin('roles', (j) =>
      j
        .onRef('roles.id', '=', 'user_roles.role_id')
        .onRef('roles.tenant_id', '=', 'user_roles.tenant_id'),
    )
    .select('roles.key')
    .where('user_roles.user_id', '=', userId)
    .where('roles.key', '=', 'principal')
    .where((eb) =>
      eb.or([
        eb('user_roles.valid_until', 'is', null),
        eb('user_roles.valid_until', '>', new Date()),
      ]),
    )
    .executeTakeFirst();
  return row !== undefined;
}

export const principalRefused = () =>
  new HttpError(
    409,
    'principal',
    "Another principal's account is changed only by KodSpot support. Write to them if it needs blocking, signing out, a new password or a new email.",
  );

type Action = 'block' | 'delete';
const TARGET: Record<Action, string> = {
  block: USER_STATUS.blocked,
  delete: USER_STATUS.deletionPending,
};
/** What each action may start from. */
const FROM: Record<Action, readonly string[]> = {
  block: [USER_STATUS.active, USER_STATUS.invited],
  delete: [USER_STATUS.active, USER_STATUS.invited, USER_STATUS.blocked],
};

/**
 * J12.4 for every route: more than 5 blocks or deletions by one person in 10 minutes, counted
 * however they arrive (one at a time, in bulk, at the same moment), need a fresh check. Taken
 * inside the transaction, under a lock per person, so calls sent together are counted together.
 */
async function gate(trx: Db, actor: RequestUser, adding: number): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtextextended(${`removal:${actor.tenantId}:${actor.id}`}, 0))`.execute(
    trx,
  );
  const recent = await trx
    .selectFrom('audit_log')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('actor_id', '=', actor.id)
    .where('action', 'in', ['person.blocked', 'person.deletion_requested'])
    .where('at', '>', new Date(Date.now() - 10 * 60_000))
    .executeTakeFirstOrThrow();
  if (Number(recent.n) + adding > BULK_WITHOUT_CHECK) requireRecentCheck(actor);
}

/** The status a person had before they were blocked or put up for deletion. */
async function statusBefore(db: Db, userId: string, current: string): Promise<string> {
  const event = await db
    .selectFrom('status_events')
    .select('from_status')
    .where('entity_type', '=', 'user')
    .where('entity_id', '=', userId)
    .where('to_status', '=', current)
    .orderBy('at', 'desc')
    .limit(1)
    .executeTakeFirst();
  const before = event?.from_status;
  return before === USER_STATUS.invited || before === USER_STATUS.blocked
    ? before
    : USER_STATUS.active;
}

/**
 * Blocks or puts one person up for deletion, inside the caller's transaction. Returns false when
 * they cannot be (themselves, or already blocked, deleted or erased), so a bulk action skips them.
 * The audit entry goes to `audits`, which the caller writes once at the end: the college's audit
 * chain lock is then not held while a bulk action goes through everyone (audit A91).
 */
async function apply(
  trx: Db,
  queue: Queue,
  actor: RequestUser,
  userId: string,
  action: Action,
  reason: string,
  requestId: string,
  audits: AuditEntry[],
): Promise<boolean> {
  if (userId === actor.id || (await isPrincipal(trx, userId))) return false;
  const person = await trx
    .selectFrom('users')
    .select(['id', 'status'])
    .where('id', '=', userId)
    .forUpdate()
    .executeTakeFirst();
  if (!person || !FROM[action].includes(person.status)) return false;
  const due = action === 'delete' ? new Date(Date.now() + GRACE_DAYS * 86_400_000) : null;
  await trx
    .updateTable('users')
    .set({ status: TARGET[action], ...(due ? { deletion_scheduled_for: due } : {}) })
    .where('id', '=', userId)
    .execute();
  // Every session ends at once (J12.1): the next tap is signed out.
  await trx.deleteFrom('auth_sessions').where('user_id', '=', userId).execute();
  // An undo must not hand the account to whoever holds a reset link sent before.
  await endResetLinks(trx, userId);
  await recordStatus(trx, {
    entityType: 'user',
    entityId: userId,
    from: person.status,
    to: TARGET[action],
    actorId: actor.id,
    reason,
  });
  if (due) {
    // The person is told (J12.2); the email is called off if it is undone first.
    const email = await trx
      .insertInto('email_messages')
      .values({ user_id: userId, requested_by: actor.id, template: 'deletion_notice' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await queue.send(
      QUEUES.email,
      { tenantId: actor.tenantId, emailId: email.id },
      { db: inTransaction(trx) },
    );
  }
  audits.push({
    actorId: actor.id,
    action: action === 'block' ? 'person.blocked' : 'person.deletion_requested',
    entityType: 'user',
    entityId: userId,
    before: { status: person.status },
    after: { status: TARGET[action], reason, ...(due ? { deleteOn: due.toISOString() } : {}) },
    requestId,
  });
  return true;
}

export function registerRemoval(router: Router, db: Db, queue: Queue): void {
  for (const action of ['block', 'delete'] as const)
    router.guarded({
      method: 'POST',
      url: `/api/people/:id/${action}`,
      permission: 'people.manage',
      rateLimit: { max: 30, timeWindow: '1 hour', per: 'session' },
      params: IdParams,
      body: z.object({ reason: Reason }),
      response: z.object({ ok: z.literal(true) }),
      handler: async ({ user, params, body, req }) => {
        if (params.id === user.id)
          throw new HttpError(409, 'self', 'You cannot do this to your own account.');
        if (await isPrincipal(db, params.id)) throw principalRefused();
        const done = await db.transaction().execute(async (trx) => {
          await gate(trx, user, 1);
          const audits: AuditEntry[] = [];
          const applied = await apply(
            trx,
            queue,
            user,
            params.id,
            action,
            body.reason,
            req.id,
            audits,
          );
          await writeAudits(trx, audits);
          return applied;
        });
        if (!done) {
          const exists = await db
            .selectFrom('users')
            .select('status')
            .where('id', '=', params.id)
            .executeTakeFirst();
          if (!exists || exists.status === USER_STATUS.erased) throw notFound();
          throw new HttpError(
            409,
            'not_now',
            `This account is ${exists.status.replace('_', ' ')}.`,
          );
        }
        return { ok: true as const };
      },
    });

  // Undoes a block, or a deletion still in its grace (J12.1, J12.2): back to how it was.
  for (const [url, from, auditAction] of [
    ['unblock', USER_STATUS.blocked, 'person.unblocked'],
    ['restore', USER_STATUS.deletionPending, 'person.deletion_undone'],
  ] as const)
    router.guarded({
      method: 'POST',
      url: `/api/people/:id/${url}`,
      permission: 'people.manage',
      params: IdParams,
      response: z.object({ ok: z.literal(true), status: z.string() }),
      handler: async ({ user, params, req }) => {
        if (await isPrincipal(db, params.id)) throw principalRefused();
        return db.transaction().execute(async (trx) => {
          const person = await trx
            .selectFrom('users')
            .select(['id', 'status'])
            .where('id', '=', params.id)
            .forUpdate()
            .executeTakeFirst();
          if (!person || person.status === USER_STATUS.erased) throw notFound();
          if (person.status !== from)
            throw new HttpError(
              409,
              'not_now',
              `This account is ${person.status.replace('_', ' ')}.`,
            );
          const back = await statusBefore(trx, person.id, from);
          await trx
            .updateTable('users')
            .set({ status: back, deletion_scheduled_for: null })
            .where('id', '=', person.id)
            .execute();
          // Back in: a pause someone else put on their sign-in meanwhile is lifted (audit A27).
          await clearAttemptsOf(trx, person.id);
          await recordStatus(trx, {
            entityType: 'user',
            entityId: person.id,
            from,
            to: back,
            actorId: user.id,
          });
          await writeAudit(trx, {
            actorId: user.id,
            action: auditAction,
            entityType: 'user',
            entityId: person.id,
            before: { status: from },
            after: { status: back },
            requestId: req.id,
          });
          return { ok: true as const, status: back };
        });
      },
    });

  // Several at once (J12.4): over 5 needs a check in the last 10 minutes and a typed confirmation.
  router.guarded({
    method: 'POST',
    url: '/api/people/bulk',
    permission: 'people.manage',
    rateLimit: { max: 20, timeWindow: '1 hour', per: 'session' },
    body: z.object({
      action: z.enum(['block', 'delete']),
      ids: z.array(z.uuid()).min(1).max(500),
      reason: Reason,
      /** "BLOCK 6" or "DELETE 6", typed, when more than 5. */
      confirm: z.string().trim().max(40).optional(),
    }),
    response: z.object({ done: z.number(), skipped: z.number() }),
    handler: async ({ user, body, req }) => {
      const ids = [...new Set(body.ids)];
      if (ids.length > BULK_WITHOUT_CHECK) {
        requireRecentCheck(user);
        const expected = `${body.action.toUpperCase()} ${ids.length}`;
        if (body.confirm !== expected)
          throw new HttpError(400, 'confirm_required', `Type ${expected} to confirm.`, [
            { path: 'confirm', message: `Type ${expected} to confirm.` },
          ]);
      }
      let done = 0;
      await db.transaction().execute(async (trx) => {
        await gate(trx, user, ids.length);
        const audits: AuditEntry[] = [];
        for (const id of ids)
          if (await apply(trx, queue, user, id, body.action, body.reason, req.id, audits))
            done += 1;
        audits.push({
          actorId: user.id,
          action:
            body.action === 'block' ? 'people.bulk_blocked' : 'people.bulk_deletion_requested',
          entityType: 'tenant',
          after: { asked: ids.length, done, reason: body.reason },
          requestId: req.id,
        });
        await writeAudits(trx, audits);
      });
      return { done, skipped: ids.length - done };
    },
  });
}
