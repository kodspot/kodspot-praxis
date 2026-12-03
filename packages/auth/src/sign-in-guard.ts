// Progressive delays and the temporary lock for email sign-in (SECURITY.md section 6).
// Counted per email, whether or not the account exists, so the lock reveals nothing.
import { createHash } from 'node:crypto';
import type { Db } from '@praxis/db';

const MINUTE = 60_000;
export const WINDOW_MS = 15 * MINUTE;
export const LOCK_MS = 15 * MINUTE;
const WINDOW_LIMIT = 5; // failures within one window
const CONSECUTIVE_LIMIT = 10; // failures without a success in between
const MAX_DELAY_MS = 8_000;

export interface Attempts {
  window_started_at: Date;
  window_failures: number;
  consecutive_failures: number;
  locked_until: Date | null;
}

export function isLocked(attempts: Attempts | undefined, now: Date): boolean {
  return !!attempts?.locked_until && attempts.locked_until > now;
}

/** No delay for the first two failures, then 1 s, 2 s, 4 s, 8 s at most. */
export function delayMs(attempts: Attempts | undefined): number {
  const failures = attempts?.consecutive_failures ?? 0;
  return failures < 2 ? 0 : Math.min(1000 * 2 ** (failures - 2), MAX_DELAY_MS);
}

export function afterFailure(previous: Attempts | undefined, now: Date): Attempts {
  const windowOpen =
    previous !== undefined && now.getTime() - previous.window_started_at.getTime() < WINDOW_MS;
  const window_started_at = windowOpen ? previous.window_started_at : now;
  const window_failures = (windowOpen ? previous.window_failures : 0) + 1;
  const consecutive_failures = (previous?.consecutive_failures ?? 0) + 1;
  const locks = [previous?.locked_until ?? null];
  if (window_failures >= WINDOW_LIMIT)
    locks.push(new Date(window_started_at.getTime() + WINDOW_MS));
  if (consecutive_failures >= CONSECUTIVE_LIMIT) locks.push(new Date(now.getTime() + LOCK_MS));
  const latest = Math.max(...locks.map((d) => d?.getTime() ?? 0));
  return {
    window_started_at,
    window_failures,
    consecutive_failures,
    locked_until: latest > 0 ? new Date(latest) : null,
  };
}

export function emailHash(email: string): Buffer {
  return createHash('sha256').update(email.trim().toLowerCase()).digest();
}

// The functions below run inside the request's tenant context.

export function readAttempts(db: Db, email: string): Promise<Attempts | undefined> {
  return db
    .selectFrom('auth_sign_in_attempts')
    .select(['window_started_at', 'window_failures', 'consecutive_failures', 'locked_until'])
    .where('email_hash', '=', emailHash(email))
    .executeTakeFirst();
}

export function recordFailure(db: Db, email: string, now: Date): Promise<void> {
  const hash = emailHash(email);
  return db.transaction().execute(async (trx) => {
    // Lock the row so two failures at the same moment are both counted.
    const previous = await trx
      .selectFrom('auth_sign_in_attempts')
      .select(['window_started_at', 'window_failures', 'consecutive_failures', 'locked_until'])
      .where('email_hash', '=', hash)
      .forUpdate()
      .executeTakeFirst();
    const next = afterFailure(previous, now);
    await trx
      .insertInto('auth_sign_in_attempts')
      .values({ email_hash: hash, ...next })
      .onConflict((oc) => oc.columns(['tenant_id', 'email_hash']).doUpdateSet(next))
      .execute();
  });
}

export async function clearAttempts(db: Db, email: string): Promise<void> {
  await db.deleteFrom('auth_sign_in_attempts').where('email_hash', '=', emailHash(email)).execute();
}
