// Creating people is our own code, not the auth library's admin plugin (ADR-0005): a user row
// and its credential row, in the tenant in context.
import { createHash } from 'node:crypto';
import type { Db } from '@praxis/db';
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN } from './password.ts';
import { clearAttemptsOf } from './sign-in-guard.ts';

const RESET_PREFIX = 'reset-password:';

/**
 * How the auth library stores a reset token's row: the SHA-256 of the token, behind a readable
 * prefix, so a person's open links can be found and ended. A copy of the database resets no one.
 */
export const resetIdentifier = {
  prefix: RESET_PREFIX,
  hash: async (identifier: string) =>
    `${RESET_PREFIX}${createHash('sha256').update(identifier).digest('base64url')}`,
};

/**
 * Ends a person's unused reset links. Called when a link may have gone to the wrong hands: their
 * email changes, a one-time password replaces theirs, or they are blocked or deleted (an undo
 * must not hand the account to whoever holds an old link).
 */
export async function endResetLinks(db: Db, userId: string): Promise<void> {
  await db
    .deleteFrom('auth_verifications')
    .where('value', '=', userId)
    .where('identifier', 'like', `${RESET_PREFIX}%`)
    .execute();
}

export interface NewPerson {
  email: string;
  name: string;
  /** Leave out for an invite: the person sets one from the link, and cannot sign in until then. */
  password?: string | undefined;
  urn?: string | undefined;
  /** 'YYYY-MM-DD'. Give it only for people under 18. */
  dateOfBirth?: string | undefined;
  mustChangePassword?: boolean;
  status?: 'invited' | 'active';
  /** False for a student added without a date of birth: asked once at first sign-in (Phase 17c). */
  ageConfirmed?: boolean;
}

function checkLength(password: string): void {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    throw new Error(`Passwords are ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`);
  }
}

export async function createPerson(db: Db, person: NewPerson): Promise<{ id: string }> {
  if (person.password !== undefined) checkLength(person.password);
  const passwordHash = person.password === undefined ? null : await hashPassword(person.password);
  // Joins the caller's transaction when given one, so the caller's audit entry lands with it.
  const write = async (trx: Db) => {
    const user = await trx
      .insertInto('users')
      .values({
        email: person.email.trim().toLowerCase(),
        name: person.name.trim(),
        urn: person.urn ?? null,
        date_of_birth: person.dateOfBirth ?? null,
        must_change_password: person.mustChangePassword ?? true,
        status: person.status ?? 'active',
        age_confirmed_at: person.ageConfirmed === false ? null : new Date(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (passwordHash) await saveCredential(trx, user.id, passwordHash);
    return user;
  };
  return db.isTransaction ? write(db) : db.transaction().execute(write);
}

/**
 * Sets a person's password, replacing any earlier one, and lifts a pause on their sign-in: it is
 * their new way in. Runs in the tenant in context.
 */
export async function setPassword(db: Db, userId: string, password: string): Promise<void> {
  checkLength(password);
  const passwordHash = await hashPassword(password);
  const write = async (trx: Db) => {
    await trx
      .deleteFrom('auth_accounts')
      .where('user_id', '=', userId)
      .where('provider_id', '=', 'credential')
      .execute();
    await saveCredential(trx, userId, passwordHash);
    await clearAttemptsOf(trx, userId);
  };
  await (db.isTransaction ? write(db) : db.transaction().execute(write));
}

async function saveCredential(db: Db, userId: string, passwordHash: string): Promise<void> {
  await db
    .insertInto('auth_accounts')
    .values({
      user_id: userId,
      account_id: userId,
      provider_id: 'credential',
      password: passwordHash,
    })
    .execute();
}
