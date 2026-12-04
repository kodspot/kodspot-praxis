// Accepting an invite (J1.2): the single-use link sets the person's first password. Public: the
// token is the proof. It arrives in the URL fragment, so no server or Referer ever sees it.
import { isBreached, PASSWORD_MAX, PASSWORD_MIN, setPassword } from '@praxis/auth';
import { hashToken, recordStatus, writeAudit, type Db } from '@praxis/db';
import { USER_STATUS } from '@praxis/shared';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';

const invalid = () =>
  new HttpError(
    400,
    'invite_invalid',
    'This link has expired or was already used. Ask your college to send a new one.',
  );

/** The breach check, or a 503 if the service cannot be asked: the person can try again. */
async function breached(password: string): Promise<boolean> {
  try {
    return await isBreached(password, AbortSignal.timeout(5000));
  } catch {
    throw new HttpError(
      503,
      'breach_check_unavailable',
      'We could not check this password just now. Try again in a minute.',
    );
  }
}

export function registerInvites(router: Router, db: Db, breachCheck: boolean): void {
  router.open({
    method: 'POST',
    url: '/api/invites/accept',
    body: z.object({
      token: z.string().regex(/^[\w-]{43}$/),
      password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
    }),
    response: z.object({ email: z.string() }),
    handler: async ({ body, req }) => {
      const now = new Date();
      const invite = await db
        .selectFrom('invites')
        .innerJoin('users', 'users.id', 'invites.user_id')
        .select(['invites.id', 'invites.user_id', 'users.email', 'users.status'])
        .where('invites.token_hash', '=', hashToken(body.token))
        .where('invites.used_at', 'is', null)
        .where('invites.expires_at', '>', now)
        .executeTakeFirst();
      // Only for someone who has not set a password yet: a link can never reset an active account.
      if (invite?.status !== USER_STATUS.invited) throw invalid();
      if (breachCheck && (await breached(body.password))) {
        throw new HttpError(
          400,
          'PASSWORD_COMPROMISED',
          'This password appears in known data breaches. Choose another.',
        );
      }
      await db.transaction().execute(async (trx) => {
        // Claimed first: of two uses at the same moment, only one gets the row.
        const claimed = await trx
          .updateTable('invites')
          .set({ used_at: now })
          .where('id', '=', invite.id)
          .where('used_at', 'is', null)
          .where('expires_at', '>', now)
          .returning('id')
          .executeTakeFirst();
        if (!claimed) throw invalid();
        await setPassword(trx, invite.user_id, body.password);
        const activated = await trx
          .updateTable('users')
          .set({ status: USER_STATUS.active, must_change_password: false })
          .where('id', '=', invite.user_id)
          .where('status', '=', USER_STATUS.invited)
          .returning('id')
          .executeTakeFirst();
        if (!activated) throw invalid();
        await recordStatus(trx, {
          entityType: 'user',
          entityId: invite.user_id,
          from: USER_STATUS.invited,
          to: USER_STATUS.active,
          actorId: invite.user_id,
          reason: 'invite accepted',
        });
        // Like a password reset: any earlier session ends.
        await trx.deleteFrom('auth_sessions').where('user_id', '=', invite.user_id).execute();
        await writeAudit(trx, {
          actorId: invite.user_id,
          action: 'invite.accepted',
          entityType: 'user',
          entityId: invite.user_id,
          requestId: req.id,
        });
      });
      return { email: invite.email };
    },
  });
}
