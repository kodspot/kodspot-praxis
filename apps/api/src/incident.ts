// The operator's steps for a taken-over account (INCIDENT_RUNBOOK section 3), run by the admin CLI.
// They run as the app role inside the college's context, so row-level security keeps every
// statement to that one college, and each step is one transaction with its audit entry.
import { clearAttemptsOf, endResetLinks, setPassword } from '@praxis/auth';
import { recordStatus, runWithTenant, sql, writeAudit, type Db } from '@praxis/db';
import { USER_STATUS } from '@praxis/shared';
import { endInvites, oneTimePassword } from './people.ts';

async function collegeAt(db: Db, host: string): Promise<string> {
  const { rows } = await sql<{
    id: string | null;
  }>`select resolve_tenant(${host.trim().toLowerCase()}) as id`.execute(db);
  const id = rows[0]?.id;
  if (!id) throw new Error(`There is no college at ${host}.`);
  return id;
}

async function personIn(trx: Db, email: string) {
  const person = await trx
    .selectFrom('users')
    .select(['id', 'status'])
    .where(sql<string>`lower(email)`, '=', email.trim().toLowerCase())
    .forUpdate()
    .executeTakeFirst();
  if (!person) throw new Error('There is no such person at this college.');
  return person;
}

const count = (result: { numDeletedRows: bigint } | undefined) =>
  Number(result?.numDeletedRows ?? 0);

/**
 * Closes every way into an account and keeps it blocked: its sessions, passkeys, authenticator and
 * reset or invite links go, and its password is replaced by a one-time password that works only
 * once the account is reopened, and must then be changed. The principal's own account included.
 */
export async function lockAccount(
  db: Db,
  host: string,
  email: string,
  reason: string,
): Promise<{ oneTimePassword: string }> {
  const tenantId = await collegeAt(db, host);
  return runWithTenant(tenantId, () =>
    db.transaction().execute(async (trx) => {
      const person = await personIn(trx, email);
      const allowed: string[] = [USER_STATUS.active, USER_STATUS.invited, USER_STATUS.blocked];
      if (!allowed.includes(person.status))
        throw new Error(`This account is ${person.status}; there is nothing to lock.`);
      const password = oneTimePassword();
      await trx
        .updateTable('users')
        // The second factor is deleted below, so its flag goes too: otherwise a reopened account
        // meets a second step it can no longer pass, and is never offered a new one.
        .set({ status: USER_STATUS.blocked, must_change_password: true, two_factor_enabled: false })
        .where('id', '=', person.id)
        .execute();
      await setPassword(trx, person.id, password);
      await endResetLinks(trx, person.id);
      await endInvites(trx, person.id);
      const by = (table: 'auth_sessions' | 'auth_passkeys' | 'auth_two_factors') =>
        trx.deleteFrom(table).where('user_id', '=', person.id).executeTakeFirst().then(count);
      const sessions = await by('auth_sessions');
      const passkeys = await by('auth_passkeys');
      const factors = await by('auth_two_factors');
      await trx.deleteFrom('auth_code_uses').where('user_id', '=', person.id).execute();
      if (person.status !== USER_STATUS.blocked)
        await recordStatus(trx, {
          entityType: 'user',
          entityId: person.id,
          from: person.status,
          to: USER_STATUS.blocked,
          reason,
        });
      await writeAudit(trx, {
        actorKind: 'platform',
        action: 'person.locked_by_operator',
        entityType: 'user',
        entityId: person.id,
        before: { status: person.status },
        after: { status: USER_STATUS.blocked, sessions, passkeys, factors, reason },
      });
      return { oneTimePassword: password };
    }),
  );
}

/** Reopens a blocked account; the person signs in with the one-time password and sets their own. */
export async function reopenAccount(
  db: Db,
  host: string,
  email: string,
  reason: string,
): Promise<void> {
  const tenantId = await collegeAt(db, host);
  await runWithTenant(tenantId, () =>
    db.transaction().execute(async (trx) => {
      const person = await personIn(trx, email);
      if (person.status !== USER_STATUS.blocked)
        throw new Error(`This account is ${person.status}, not blocked.`);
      await trx
        .updateTable('users')
        .set({ status: USER_STATUS.active })
        .where('id', '=', person.id)
        .execute();
      await clearAttemptsOf(trx, person.id);
      await recordStatus(trx, {
        entityType: 'user',
        entityId: person.id,
        from: USER_STATUS.blocked,
        to: USER_STATUS.active,
        reason,
      });
      await writeAudit(trx, {
        actorKind: 'platform',
        action: 'person.reopened_by_operator',
        entityType: 'user',
        entityId: person.id,
        before: { status: USER_STATUS.blocked },
        after: { status: USER_STATUS.active, reason },
      });
    }),
  );
}
