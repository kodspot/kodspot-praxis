// Creating people is our own code, not the auth library's admin plugin (ADR-0005): a user row
// and its credential row, in the tenant in context.
import type { Db } from '@praxis/db';
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN } from './password.ts';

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
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (passwordHash) await saveCredential(trx, user.id, passwordHash);
    return user;
  };
  return db.isTransaction ? write(db) : db.transaction().execute(write);
}

/** Sets a person's password, replacing any earlier one. Runs in the tenant in context. */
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
