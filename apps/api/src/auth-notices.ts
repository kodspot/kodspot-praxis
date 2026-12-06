// The auth library's emails (SECURITY.md section 3): a password-reset link, and notices that a
// password changed or a passkey was added. Queued in the background, after the library has
// answered, so a reset request for an unknown address takes as long as one for a known address.
import type { AuthNotice } from '@praxis/auth';
import {
  currentTenantId,
  inTransaction,
  log,
  QUEUES,
  seal,
  sql,
  type Db,
  type Queue,
} from '@praxis/db';

/** At most this many reset emails per person an hour, so the form cannot flood a mailbox. */
export const RESETS_PER_HOUR = 3;

/** Queues the email for a notice. Never throws: a failure is logged without the address. */
export function authNotices(
  db: Db,
  queue: Queue,
  key: Buffer,
): (notice: AuthNotice) => Promise<void> {
  return async (notice) => {
    try {
      const tenantId = currentTenantId();
      if (!tenantId) throw new Error('no college in context');
      const person = await db
        .selectFrom('users')
        .select('status')
        .where('id', '=', notice.userId)
        .executeTakeFirst();
      // Only an active account gets a reset link. Someone invited uses their invite link; a
      // blocked account, or one being deleted, cannot sign in at all.
      if (person?.status !== 'active') return;
      await db.transaction().execute(async (trx) => {
        if (notice.kind === 'password_reset') {
          // Counted under a lock per person, so requests sent together are counted together.
          await sql`select pg_advisory_xact_lock(hashtextextended(${`reset:${tenantId}:${notice.userId}`}, 0))`.execute(
            trx,
          );
          const recent = await trx
            .selectFrom('email_messages')
            .select((eb) => eb.fn.countAll<string>().as('n'))
            .where('user_id', '=', notice.userId)
            .where('template', '=', 'password_reset')
            .where('created_at', '>', new Date(Date.now() - 3_600_000))
            .executeTakeFirstOrThrow();
          if (Number(recent.n) >= RESETS_PER_HOUR) return;
        }
        const email = await trx
          .insertInto('email_messages')
          .values({ user_id: notice.userId, requested_by: notice.userId, template: notice.kind })
          .returning('id')
          .executeTakeFirstOrThrow();
        await queue.send(
          QUEUES.email,
          {
            tenantId,
            emailId: email.id,
            ...(notice.kind === 'password_reset'
              ? { token: seal(key, email.id, Buffer.from(notice.token)).toString('base64url') }
              : {}),
          },
          { db: inTransaction(trx) },
        );
      });
    } catch (error) {
      log.error(
        `Auth email not queued (${notice.kind}): ${error instanceof Error ? error.name : 'error'}`,
      );
    }
  };
}
