// Progressive delays and the temporary lock for email sign-in (SECURITY.md section 6).
// Counted per email, whether or not the account exists, so the lock reveals nothing.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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

/**
 * Whose count an attempt goes to: the email's, or, from a device that signed in to the account
 * before, that device's own. Someone else's failures then never pause the owner on their own
 * phone (audit A27); the device's guesses are counted and paused the same way.
 */
function attemptsKey(email: string, device: string | null): Buffer {
  if (device === null) return emailHash(email);
  return createHash('sha256').update(`device:${device}:${email.trim().toLowerCase()}`).digest();
}

// The functions below run inside the request's tenant context.

const KNOWN_DEVICE_TAG = 'known-device';

/** The account's password hash, which a known device is bound to: a new password forgets them. */
async function passwordHashOf(db: Db, email: string): Promise<string | null> {
  const row = await db
    .selectFrom('users as u')
    .innerJoin('auth_accounts as a', 'a.user_id', 'u.id')
    .select('a.password')
    .where('u.email', '=', email.trim().toLowerCase())
    .where('a.provider_id', '=', 'credential')
    .executeTakeFirst();
  return row?.password ?? null;
}

function deviceTag(secret: string, device: string, email: string, passwordHash: string): string {
  return createHmac('sha256', secret)
    .update(`${KNOWN_DEVICE_TAG}\n${device}\n${email.trim().toLowerCase()}\n${passwordHash}`)
    .digest('base64url');
}

/** The cookie that marks this device as having signed in to the account with its password. */
export async function knownDeviceCookie(
  db: Db,
  secret: string,
  email: string,
): Promise<string | null> {
  const passwordHash = await passwordHashOf(db, email);
  if (!passwordHash) return null;
  const device = randomBytes(16).toString('base64url');
  return `${device}.${deviceTag(secret, device, email, passwordHash)}`;
}

/** The device's id, if the cookie was made for this email and its current password. */
export async function knownDevice(
  db: Db,
  secret: string,
  cookie: string | null,
  email: string,
): Promise<string | null> {
  const [device, tag, extra] = (cookie ?? '').split('.');
  if (!device || !tag || extra !== undefined) return null;
  const passwordHash = await passwordHashOf(db, email);
  if (!passwordHash) return null;
  const given = Buffer.from(tag);
  const expected = Buffer.from(deviceTag(secret, device, email, passwordHash));
  return given.length === expected.length && timingSafeEqual(given, expected) ? device : null;
}

/**
 * Counts a sign-in as failed before its password is checked; a success clears the count. Parallel
 * guesses queue on the row lock, so each one sees the count the one before it left.
 * Returns the count from before this attempt, and whether the account is paused.
 */
export function reserveAttempt(
  db: Db,
  email: string,
  now: Date,
  device: string | null = null,
): Promise<{ locked: boolean; previous: Attempts }> {
  const hash = attemptsKey(email, device);
  return db.transaction().execute(async (trx) => {
    // One statement makes the row if needed, locks it until the transaction ends and returns it:
    // there is no moment in between when another request could delete it.
    const previous = await trx
      .insertInto('auth_sign_in_attempts')
      .values({
        email_hash: hash,
        window_started_at: now,
        window_failures: 0,
        consecutive_failures: 0,
      })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'email_hash']).doUpdateSet((eb) => ({
          email_hash: eb.ref('excluded.email_hash'),
        })),
      )
      .returning(['window_started_at', 'window_failures', 'consecutive_failures', 'locked_until'])
      .executeTakeFirstOrThrow();
    if (isLocked(previous, now)) return { locked: true, previous };
    await trx
      .updateTable('auth_sign_in_attempts')
      .set(afterFailure(previous, now))
      .where('email_hash', '=', hash)
      .execute();
    return { locked: false, previous };
  });
}

/**
 * A success clears its own count only: one on a known device leaves the email's count alone, so
 * the owner signing in gives whoever is guessing no fresh tries.
 */
export async function clearAttempts(
  db: Db,
  email: string,
  device: string | null = null,
): Promise<void> {
  await db
    .deleteFrom('auth_sign_in_attempts')
    .where('email_hash', '=', attemptsKey(email, device))
    .execute();
}

/**
 * Lifts a pause on a person's email: they were given a new way in (a reset, a one-time password,
 * an accepted invite, a reopened or unblocked account), which someone else's failures must not
 * keep shut (audit A27).
 */
export async function clearAttemptsOf(db: Db, userId: string): Promise<void> {
  const person = await db
    .selectFrom('users')
    .select('email')
    .where('id', '=', userId)
    .executeTakeFirst();
  if (person) await clearAttempts(db, person.email);
}

const CODE_LIMIT = 5;
const CODE_LOCK_MS = 15 * MINUTE;

/**
 * Authenticator codes typed inside a session (the library counts only those typed at sign-in).
 * Counted before the check, like sign-ins; 5 wrong in a row lock the codes for 15 minutes.
 * Returns false while locked.
 */
export function reserveCodeCheck(db: Db, userId: string, now: Date): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const row = await trx
      .selectFrom('auth_two_factors')
      .select(['id', 'failed_verification_count', 'locked_until'])
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
    if (!row) return true; // no authenticator app: the library refuses any code
    if (row.locked_until && row.locked_until > now) return false;
    const failures = row.failed_verification_count + 1;
    await trx
      .updateTable('auth_two_factors')
      .set({
        failed_verification_count: failures,
        locked_until: failures >= CODE_LIMIT ? new Date(now.getTime() + CODE_LOCK_MS) : null,
      })
      .where('id', '=', row.id)
      .execute();
    return true;
  });
}

export async function clearCodeChecks(db: Db, userId: string): Promise<void> {
  await db
    .updateTable('auth_two_factors')
    .set({ failed_verification_count: 0, locked_until: null })
    .where('user_id', '=', userId)
    .execute();
}

/** How long a code that passed stays spent: the library takes it one 30-second step either side. */
export const CODE_REUSE_MS = 90_000;

/**
 * Spends an authenticator code that just passed (ASVS V6.5.1). False if it already passed for this
 * person within the last 90 seconds: the primary key lets one of two at once through.
 */
export async function takeCode(db: Db, userId: string, code: string, now: Date): Promise<boolean> {
  await db
    .deleteFrom('auth_code_uses')
    .where('user_id', '=', userId)
    .where('used_at', '<', new Date(now.getTime() - CODE_REUSE_MS))
    .execute();
  const taken = await db
    .insertInto('auth_code_uses')
    .values({
      user_id: userId,
      code_hash: createHash('sha256').update(`${userId}:${code}`).digest(),
      used_at: now,
    })
    .onConflict((oc) => oc.columns(['tenant_id', 'user_id', 'code_hash']).doNothing())
    .returning('user_id')
    .executeTakeFirst();
  return taken !== undefined;
}
