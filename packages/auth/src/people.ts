// Creating people is our own code, not the auth library's admin plugin (ADR-0005): a user row
// and its credential row, in the tenant in context.
import type { Db } from '@praxis/db';
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN } from './password.ts';

export interface NewPerson {
  email: string;
  name: string;
  password: string;
  urn?: string | undefined;
  /** 'YYYY-MM-DD'. Give it only for people under 18. */
  dateOfBirth?: string | undefined;
  mustChangePassword?: boolean;
}

export async function createPerson(db: Db, person: NewPerson): Promise<{ id: string }> {
  if (person.password.length < PASSWORD_MIN || person.password.length > PASSWORD_MAX) {
    throw new Error(`Passwords are ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`);
  }
  const passwordHash = await hashPassword(person.password);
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
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('auth_accounts')
      .values({
        user_id: user.id,
        account_id: user.id,
        provider_id: 'credential',
        password: passwordHash,
      })
      .execute();
    return user;
  };
  return db.isTransaction ? write(db) : db.transaction().execute(write);
}
