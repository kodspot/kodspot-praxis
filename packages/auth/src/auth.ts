// Better Auth (ADR-0005) behind our own interface. Nothing outside packages/auth imports it.
//
// One instance per college origin, built on first use: the base URL, the trusted origin, the
// passkey relying-party id and the cookies all come from that exact host (SECURITY.md 2 and 3).
// All instances share the tenant-aware database, so every auth query is row-level secured.
import { passkey } from '@better-auth/passkey';
import { log, recordStatus, writeAudit, type Db } from '@praxis/db';
import { USER_STATUS } from '@praxis/shared';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from 'better-auth/api';
import { haveIBeenPwned, twoFactor } from 'better-auth/plugins';
import { frontDoor } from './front-door.ts';
import { signedSessionToken } from './http.ts';
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from './password.ts';
import { resetIdentifier } from './people.ts';
import { consume } from './rate-window.ts';
import {
  clearAttempts,
  clearAttemptsOf,
  clearCodeChecks,
  delayMs,
  knownDevice,
  knownDeviceCookie,
  reserveAttempt,
  reserveCodeCheck,
  takeCode,
} from './sign-in-guard.ts';

/**
 * An email the library asks for (SECURITY.md section 3): a reset link, or a notice that the
 * person's password changed or a passkey was added to their account.
 */
export type AuthNotice =
  | { kind: 'password_reset'; userId: string; token: string }
  | { kind: 'password_changed' | 'passkey_added'; userId: string };

export interface AuthOptions {
  db: Db;
  secret: string;
  /** Check new passwords against Have I Been Pwned. Off only in offline tests. */
  breachCheck: boolean;
  /** Turnstile on sign-in and password reset. Off only in offline tests. */
  turnstile?: { secretKey: string; verifyUrl?: string | undefined } | undefined;
  /** The request header in which the API passes the client IP it trusts. */
  clientIpHeader: string;
  /**
   * Must return at once and never throw: the email is queued in the background. Waiting would let
   * a reset request for a known address take longer than one for an unknown address.
   */
  notify: (notice: AuthNotice) => void;
  /** Replaces the wait between failed sign-ins in tests. */
  sleep?: (ms: number) => Promise<void>;
}

export type Auth = ReturnType<typeof buildAuth>;

const DAY_S = 24 * 3600;
/** Marks a device that signed in to an account with its password: its own failed-sign-in count. */
const KNOWN_DEVICE_COOKIE = 'known_device';
/** Whose password a request just reset: the library tells its reset hook, not its after hook. */
const resetBy = new WeakMap<Request, string>();
// Signing in is allowed for these statuses only. Blocking also deletes the sessions.
const ACTIVE_STATUSES = new Set(['active', 'invited']);
/** A one-time password the person never replaced stops working after this, as an invite link does. */
export const ONE_TIME_PASSWORD_MS = 7 * DAY_S * 1000;
// These record a passkey (with fingerprint or face) or second-factor check on the session.
// Registering a passkey counts: it needs user verification, and FACTOR_PATHS makes sure only an
// account's first factor can be registered without an earlier strong check. The attendance
// fingerprint-or-face check counts only a passkey sign-in (last_passkey_auth_at).
const STRONG_AUTH_PATHS = new Set([
  '/passkey/verify-registration',
  '/passkey/verify-authentication',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
]);
// Typed codes: guessable, so counted and locked inside a session too.
const CODE_PATHS = new Set(['/two-factor/verify-totp', '/two-factor/verify-backup-code']);
// Managing second factors. Once an account has one, these need a strong check from the last
// 10 minutes. Otherwise a stolen password could add the attacker's own factor or remove the
// owner's, and walk past MFA.
const FACTOR_PATHS = new Set([
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
  '/passkey/delete-passkey',
  '/passkey/update-passkey',
  '/two-factor/enable',
  '/two-factor/disable',
  '/two-factor/get-totp-uri',
  '/two-factor/generate-backup-codes',
]);
/** How recent a passkey or code check must be for sensitive actions (SECURITY.md section 2). */
export const STRONG_AUTH_WINDOW_MS = 10 * 60_000;

/**
 * Whether this session may change the person's factors at this path:
 * - after a passkey or code check in the last 10 minutes, always;
 * - with no factor yet, after a password sign-in in the last 10 minutes. So an old session, say
 *   one left open on a lab computer, can never add a factor that would sign its holder in;
 * - removing a passkey from an account without the authenticator app, after a password sign-in in
 *   the last 10 minutes by a session that never passed a check: a student can remove a passkey
 *   someone else added. Staff never get there without passing the check (the API's gates).
 */
async function mayManageFactors(
  db: Db,
  userId: string,
  token: string,
  now: Date,
  path: string,
): Promise<boolean> {
  const [user, ownPasskey, session] = await Promise.all([
    db.selectFrom('users').select('two_factor_enabled').where('id', '=', userId).executeTakeFirst(),
    db
      .selectFrom('auth_passkeys')
      .select('id')
      .where('user_id', '=', userId)
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('auth_sessions')
      .select(['created_at', 'last_strong_auth_at'])
      .where('token', '=', token)
      .executeTakeFirst(),
  ]);
  const recent = (at: Date | null | undefined) =>
    !!at && now.getTime() - at.getTime() < STRONG_AUTH_WINDOW_MS;
  if (recent(session?.last_strong_auth_at)) return true;
  const passwordOnly = !session?.last_strong_auth_at && recent(session?.created_at);
  if (path === '/passkey/delete-passkey' && !user?.two_factor_enabled) return passwordOnly;
  return !user?.two_factor_enabled && !ownPasskey && recent(session?.created_at);
}

/** Returns the auth instance for an origin such as https://praxis.kodspot.app. */
export function createAuthFactory(options: AuthOptions): (origin: string, appName: string) => Auth {
  // Bounded: the API calls this only for a college's own host, spelled one way (see app.ts).
  const instances = new Map<string, Auth>();
  return (rawOrigin, appName) => {
    const origin = new URL(rawOrigin).origin;
    let auth = instances.get(origin);
    if (!auth) {
      auth = buildAuth(options, origin, appName);
      instances.set(origin, auth);
    }
    return auth;
  };
}

/**
 * A password the person chose (a change or a reset): it ends the forced first change, an invited
 * account becomes active, and the person is told, so a change they did not make is noticed.
 */
async function passwordChosen(
  o: AuthOptions,
  userId: string,
  how: 'changed' | 'reset',
): Promise<void> {
  const activated = await o.db
    .updateTable('users')
    .set({ status: USER_STATUS.active })
    .where('id', '=', userId)
    .where('status', '=', USER_STATUS.invited)
    .returning('id')
    .executeTakeFirst();
  if (activated) {
    await recordStatus(o.db, {
      entityType: 'user',
      entityId: userId,
      from: USER_STATUS.invited,
      to: USER_STATUS.active,
      actorId: userId,
      reason: 'password set',
    });
  }
  await o.db
    .updateTable('users')
    .set({ must_change_password: false })
    .where('id', '=', userId)
    .execute();
  await clearAttemptsOf(o.db, userId);
  await writeAudit(o.db, {
    actorId: userId,
    action: how === 'reset' ? 'password.reset' : 'password.changed',
    entityType: 'user',
    entityId: userId,
  });
  o.notify({ kind: 'password_changed', userId });
}

/** Ends a person's sessions that never checked a passkey or code, except the one kept. */
async function endUnprovenSessions(db: Db, userId: string, keepToken: string): Promise<void> {
  await db
    .deleteFrom('auth_sessions')
    .where('user_id', '=', userId)
    .where('token', '!=', keepToken)
    .where('last_strong_auth_at', 'is', null)
    .execute();
}

/**
 * A passkey check made from inside a session opens a new one: the one it was made from ends, so
 * an older copy of its cookie stops working (ASVS V7.2.4). Its push subscriptions move over, so
 * the phone keeps its notifications.
 */
export async function replaceSession(
  db: Db,
  oldToken: string,
  fresh: { id: string; userId: string },
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const old = await trx
      .selectFrom('auth_sessions')
      .select('id')
      .where('token', '=', oldToken)
      .where('user_id', '=', fresh.userId)
      .executeTakeFirst();
    if (!old || old.id === fresh.id) return;
    await trx
      .updateTable('push_subscriptions')
      .set({ session_id: fresh.id })
      .where('session_id', '=', old.id)
      .execute();
    await trx.deleteFrom('auth_sessions').where('id', '=', old.id).execute();
  });
}

function codeOf(body: unknown): string {
  if (typeof body !== 'object' || body === null || !('code' in body)) return '';
  return typeof body.code === 'string' ? body.code : '';
}

function emailOf(body: unknown): string {
  if (typeof body !== 'object' || body === null || !('email' in body)) return '';
  return typeof body.email === 'string' ? body.email : '';
}

function buildAuth(o: AuthOptions, origin: string, appName: string) {
  const { hostname } = new URL(origin);
  const library = buildLibrary(o, origin, appName);
  return {
    ...library,
    handler: async (request: Request): Promise<Response> =>
      (await frontDoor(o, hostname, request)) ?? library.handler(request),
  };
}

function buildLibrary(o: AuthOptions, origin: string, appName: string) {
  const { hostname, protocol } = new URL(origin);
  const secure = protocol === 'https:';
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));

  return betterAuth({
    appName,
    // The library's own lines, as ours: JSON, the message only. Its other arguments can be raw
    // errors, and a database error's detail can quote an email (review, 6 Dec 2026).
    logger: {
      disableColors: true,
      log: (level, message) =>
        level === 'error' ? log.error(`Auth: ${message}`) : log.info(`Auth: ${message}`),
    },
    baseURL: origin,
    basePath: '/api/auth',
    secret: o.secret,
    database: { db: o.db, type: 'postgres' },
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    advanced: {
      database: { generateId: 'uuid' }, // the database makes UUIDv7 ids
      // We set the __Host- prefix ourselves (Secure, path /, no domain). The library would add __Secure-.
      useSecureCookies: false,
      cookiePrefix: secure ? '__Host-praxis' : 'praxis',
      defaultCookieAttributes: { secure, httpOnly: true, sameSite: 'lax', path: '/' },
      ipAddress: { ipAddressHeaders: [o.clientIpHeader] },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      password: { hash: hashPassword, verify: verifyPassword },
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      // The link is ours (/reset#token, see the web app), so the library's own URL is not used.
      sendResetPassword: async ({ user, token }) =>
        o.notify({ kind: 'password_reset', userId: user.id, token }),
      onPasswordReset: async ({ user }, request) => {
        await passwordChosen(o, user.id, 'reset');
        if (request) resetBy.set(request, user.email);
      },
    },
    user: {
      modelName: 'users',
      fields: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    session: {
      modelName: 'auth_sessions',
      // The longest idle time of any role. Shorter per-role limits are checked by the API.
      expiresIn: 7 * DAY_S,
      updateAge: DAY_S,
      // Off: the library's own "fresh session" rule (24 h) would lock students out of adding a
      // passkey for most of their 30 days. The 10-minute strong check below guards factor changes.
      freshAge: 0,
      fields: {
        expiresAt: 'expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        userId: 'user_id',
      },
    },
    account: {
      modelName: 'auth_accounts',
      fields: {
        accountId: 'account_id',
        providerId: 'provider_id',
        userId: 'user_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    verification: {
      modelName: 'auth_verifications',
      // A reset token is stored as its SHA-256 only, like an invite link: a copy of the database
      // cannot reset anyone's password.
      storeIdentifier: {
        default: 'plain',
        overrides: { [resetIdentifier.prefix]: { hash: resetIdentifier.hash } },
      },
      fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    rateLimit: {
      enabled: true,
      customStorage: { consume },
      window: 60,
      max: 100,
      // Per IP. A whole class shares the college's one public IP, so these stay high; the
      // per-account guard below does the real protecting (SECURITY.md section 6).
      customRules: {
        '/sign-in/email': { window: 900, max: 200 },
        // Codes and password changes are counted per session or sign-in cookie in front of the
        // library (front-door.ts), which lets none in without one: a count per address would let
        // anyone on the campus use it up (audit A28).
        '/change-password': false,
        '/two-factor/*': false,
        // Nothing here can be guessed (a passkey's signature, an emailed random token), so only the
        // API's own limit counts them: per session, or its higher one per address (app.ts).
        '/passkey/*': false,
        '/reset-password': false,
        '/sign-out': false,
        '/request-password-reset': { window: 3600, max: 60 },
      },
    },
    plugins: [
      twoFactor({
        issuer: appName,
        // 5 wrong codes in a row lock codes for 15 minutes, as for codes typed inside a session.
        accountLockout: { maxFailedAttempts: 5, durationSeconds: 900 },
        schema: {
          twoFactor: {
            modelName: 'auth_two_factors',
            fields: {
              backupCodes: 'backup_codes',
              userId: 'user_id',
              failedVerificationCount: 'failed_verification_count',
              lockedUntil: 'locked_until',
            },
          },
          user: { fields: { twoFactorEnabled: 'two_factor_enabled' } },
        },
      }),
      passkey({
        rpID: hostname,
        rpName: appName,
        origin,
        authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
        schema: {
          passkey: {
            modelName: 'auth_passkeys',
            fields: {
              publicKey: 'public_key',
              userId: 'user_id',
              credentialID: 'credential_id',
              deviceType: 'device_type',
              backedUp: 'backed_up',
              createdAt: 'created_at',
            },
          },
        },
      }),
      haveIBeenPwned({ enabled: o.breachCheck }),
      // Turnstile is checked in front of the library (front-door.ts), not by its captcha plugin,
      // which runs after the library has counted the request against the address (audit A28).
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/email') {
          const email = emailOf(ctx.body);
          const cookie = ctx.context.createAuthCookie(KNOWN_DEVICE_COOKIE);
          const device = await knownDevice(o.db, o.secret, ctx.getCookie(cookie.name), email);
          const { locked, previous } = await reserveAttempt(o.db, email, new Date(), device);
          if (locked) {
            throw new APIError('TOO_MANY_REQUESTS', {
              message: 'Too many failed sign-ins. Try again in 15 minutes.',
              code: 'SIGN_IN_PAUSED',
            });
          }
          const wait = delayMs(previous);
          if (wait > 0) await sleep(wait);
        }
        if (CODE_PATHS.has(ctx.path)) {
          const current = await getSessionFromCtx(ctx);
          // At sign-in (no session yet) the library counts wrong codes itself.
          if (current && !(await reserveCodeCheck(o.db, current.user.id, new Date()))) {
            throw new APIError('TOO_MANY_REQUESTS', {
              message: 'Too many wrong codes. Try again in 15 minutes.',
              code: 'CODES_PAUSED',
            });
          }
          // No "trusted device": the app never asks for one, and the library would grant it for
          // 30 days before a code is found to be reused (review, 6 Dec 2026).
          const body: Record<string, unknown> = { ...ctx.body };
          return { context: { body: { ...body, trustDevice: false } } };
        }
        if (FACTOR_PATHS.has(ctx.path)) {
          const current = await getSessionFromCtx(ctx);
          // No session: the endpoint itself refuses the call.
          if (
            current &&
            !(await mayManageFactors(
              o.db,
              current.user.id,
              current.session.token,
              new Date(),
              ctx.path,
            ))
          ) {
            throw new APIError('FORBIDDEN', {
              message: 'Confirm with your passkey or authenticator code first.',
              code: 'STRONG_AUTH_REQUIRED',
            });
          }
        }
        if (ctx.path === '/change-password') {
          const body: Record<string, unknown> = { ...ctx.body };
          // The library does not compare them; the forced first change must really change it.
          if (body.newPassword === body.currentPassword) {
            throw new APIError('BAD_REQUEST', {
              message: 'Choose a password different from the current one.',
              code: 'PASSWORD_UNCHANGED',
            });
          }
          // A password change always ends every other session (SECURITY.md section 3).
          return { context: { body: { ...body, revokeOtherSessions: true } } };
        }
        return undefined;
      }),
      after: createAuthMiddleware(async (ctx) => {
        const returned = ctx.context.returned;
        // A passkey (with fingerprint or face) or a second factor was just checked: record it on the
        // session, for staff MFA and the re-check before sensitive actions.
        if (ctx.path === '/passkey/verify-registration' && !isAPIError(returned)) {
          const current = await getSessionFromCtx(ctx);
          if (current) {
            await writeAudit(o.db, {
              actorId: current.user.id,
              action: 'passkey.added',
              entityType: 'user',
              entityId: current.user.id,
            });
            o.notify({ kind: 'passkey_added', userId: current.user.id });
          }
        }
        if (STRONG_AUTH_PATHS.has(ctx.path) && !isAPIError(returned)) {
          const fresh = ctx.context.newSession?.session;
          const current = fresh ?? (await getSessionFromCtx(ctx))?.session;
          if (!current) return;
          // The library accepted the code; it is still refused if it already passed once
          // (ASVS V6.5.1). What the library just opened is closed again.
          if (
            ctx.path === '/two-factor/verify-totp' &&
            !(await takeCode(o.db, current.userId, codeOf(ctx.body), new Date()))
          ) {
            if (fresh)
              await o.db.deleteFrom('auth_sessions').where('token', '=', fresh.token).execute();
            throw new APIError('UNAUTHORIZED', {
              message: 'That code was just used. Wait for the next one.',
              code: 'CODE_ALREADY_USED',
            });
          }
          const at = new Date();
          await o.db
            .updateTable('auth_sessions')
            .set({
              last_strong_auth_at: at,
              // The attendance check counts a passkey sign-in only: registering one proves
              // nothing about who holds the account (audit A31).
              ...(ctx.path === '/passkey/verify-authentication'
                ? { last_passkey_auth_at: at }
                : {}),
            })
            .where('token', '=', current.token)
            .execute();
          if (fresh && ctx.path === '/passkey/verify-authentication') {
            const before = signedSessionToken(ctx.headers?.get('cookie') ?? undefined, o.secret);
            if (before && before !== fresh.token) await replaceSession(o.db, before, fresh);
          }
          if (CODE_PATHS.has(ctx.path)) {
            await clearCodeChecks(o.db, current.userId);
            // A code that opened a new session (at sign-in, or when the app was just set up) ends
            // the sessions that never checked one: one opened before set-up, or a "trusted device".
            if (fresh) await endUnprovenSessions(o.db, fresh.userId, fresh.token);
          }
          return;
        }
        // Every attempt was counted as failed beforehand; a success clears the count.
        // A password change starts a new session that has passed no check: staff pass it again.
        // The device that reset the password knows it: wrong guesses elsewhere that pause the
        // account do not keep its owner out right after.
        if (ctx.path === '/reset-password' && !isAPIError(returned)) {
          const email = ctx.request && resetBy.get(ctx.request);
          const value = email ? await knownDeviceCookie(o.db, o.secret, email) : null;
          const cookie = ctx.context.createAuthCookie(KNOWN_DEVICE_COOKIE, { maxAge: 180 * DAY_S });
          if (value) ctx.setCookie(cookie.name, value, cookie.attributes);
        }
        if (ctx.path === '/sign-in/email' && !isAPIError(returned)) {
          const email = emailOf(ctx.body);
          const cookie = ctx.context.createAuthCookie(KNOWN_DEVICE_COOKIE, { maxAge: 180 * DAY_S });
          const device = await knownDevice(o.db, o.secret, ctx.getCookie(cookie.name), email);
          await clearAttempts(o.db, email, device);
          const value = await knownDeviceCookie(o.db, o.secret, email);
          if (value) ctx.setCookie(cookie.name, value, cookie.attributes);
        }
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // Runs only after the password or passkey was verified, so it reveals nothing.
          before: async (session, context) => {
            const user = await o.db
              .selectFrom('users')
              .select(['status', 'must_change_password'])
              .where('id', '=', session.userId)
              .executeTakeFirst();
            if (!user || !ACTIVE_STATUSES.has(user.status)) {
              throw new APIError('FORBIDDEN', {
                message: 'This account is not active. Contact your college.',
                code: 'ACCOUNT_INACTIVE',
              });
            }
            // A one-time password still unchanged after 7 days no longer signs in (ASVS V6.4.1).
            // Setting a password writes a new credential row, so its creation is when it was given.
            if (user.must_change_password && context?.path === '/sign-in/email') {
              const credential = await o.db
                .selectFrom('auth_accounts')
                .select('created_at')
                .where('user_id', '=', session.userId)
                .where('provider_id', '=', 'credential')
                .executeTakeFirst();
              if (credential && Date.now() - credential.created_at.getTime() > ONE_TIME_PASSWORD_MS)
                throw new APIError('FORBIDDEN', {
                  message: 'This one-time password has expired. Ask your college for a new one.',
                  code: 'PASSWORD_EXPIRED',
                });
            }
          },
        },
      },
      account: {
        update: {
          // A changed password. A reset updates "many" rows and passes only their count here:
          // onPasswordReset above takes that one.
          after: async (account) => {
            if (typeof account !== 'object' || !('password' in account) || !account.password)
              return;
            await passwordChosen(o, account.userId, 'changed');
          },
        },
      },
    },
  });
}
