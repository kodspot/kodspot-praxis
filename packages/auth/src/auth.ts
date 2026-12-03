// Better Auth (ADR-0005) behind our own interface. Nothing outside packages/auth imports it.
//
// One instance per college origin, built on first use: the base URL, the trusted origin, the
// passkey relying-party id and the cookies all come from that exact host (SECURITY.md 2 and 3).
// All instances share the tenant-aware database, so every auth query is row-level secured.
import { passkey } from '@better-auth/passkey';
import type { Db } from '@praxis/db';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { captcha, haveIBeenPwned, twoFactor } from 'better-auth/plugins';
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from './password.ts';
import { clearAttempts, delayMs, isLocked, readAttempts, recordFailure } from './sign-in-guard.ts';

export interface AuthOptions {
  db: Db;
  secret: string;
  /** Check new passwords against Have I Been Pwned. Off only in offline tests. */
  breachCheck: boolean;
  /** Turnstile on sign-in and password reset. Off only in offline tests. */
  turnstile?: { secretKey: string; verifyUrl?: string | undefined } | undefined;
  /** The request header in which the API passes the client IP it trusts. */
  clientIpHeader: string;
  /** Must not throw or wait on delivery: enqueue the mail and return. */
  sendResetPassword: (message: { to: string; url: string }) => void;
  /** Replaces the wait between failed sign-ins in tests. */
  sleep?: (ms: number) => Promise<void>;
}

export type Auth = ReturnType<typeof buildAuth>;

const DAY_S = 24 * 3600;
// Signing in is allowed for these statuses only. Blocking also deletes the sessions.
const ACTIVE_STATUSES = new Set(['active', 'invited']);
const STRONG_AUTH_PATHS = new Set([
  '/passkey/verify-authentication',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
]);

/** Returns the auth instance for an origin such as https://praxis.kodspot.online. */
export function createAuthFactory(options: AuthOptions): (origin: string, appName: string) => Auth {
  // Bounded: the API calls this only for hosts that resolved to a college.
  const instances = new Map<string, Auth>();
  return (origin, appName) => {
    let auth = instances.get(origin);
    if (!auth) {
      auth = buildAuth(options, origin, appName);
      instances.set(origin, auth);
    }
    return auth;
  };
}

function emailOf(body: unknown): string {
  if (typeof body !== 'object' || body === null || !('email' in body)) return '';
  return typeof body.email === 'string' ? body.email : '';
}

function buildAuth(o: AuthOptions, origin: string, appName: string) {
  const { hostname, protocol } = new URL(origin);
  const secure = protocol === 'https:';
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));

  return betterAuth({
    appName,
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
      sendResetPassword: async ({ user, url }) => o.sendResetPassword({ to: user.email, url }),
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
      fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    rateLimit: {
      enabled: true,
      storage: 'memory',
      window: 60,
      max: 100,
      // Per IP. A whole class shares the college's one public IP, so these stay high; the
      // per-account guard below does the real protecting (SECURITY.md section 6).
      customRules: {
        '/sign-in/email': { window: 900, max: 200 },
        '/request-password-reset': { window: 3600, max: 60 },
      },
    },
    plugins: [
      twoFactor({
        issuer: appName,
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
      ...(o.turnstile
        ? [
            captcha({
              provider: 'cloudflare-turnstile',
              secretKey: o.turnstile.secretKey,
              endpoints: ['/sign-in/email', '/request-password-reset'],
              allowedHostnames: [hostname],
              ...(o.turnstile.verifyUrl ? { siteVerifyURLOverride: o.turnstile.verifyUrl } : {}),
            }),
          ]
        : []),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/email') {
          const attempts = await readAttempts(o.db, emailOf(ctx.body));
          if (isLocked(attempts, new Date())) {
            throw new APIError('TOO_MANY_REQUESTS', {
              message: 'Too many failed sign-ins. Try again in 15 minutes.',
              code: 'SIGN_IN_PAUSED',
            });
          }
          const wait = delayMs(attempts);
          if (wait > 0) await sleep(wait);
        }
        // A password change always ends every other session (SECURITY.md section 3).
        if (ctx.path === '/change-password') {
          return { context: { body: { ...ctx.body, revokeOtherSessions: true } } };
        }
        return undefined;
      }),
      after: createAuthMiddleware(async (ctx) => {
        const returned = ctx.context.returned;
        // A passkey (with fingerprint or face) or a second factor was just checked: record it on the
        // session, for staff MFA and the re-check before sensitive actions.
        if (STRONG_AUTH_PATHS.has(ctx.path) && !isAPIError(returned)) {
          const token = ctx.context.newSession?.session.token ?? ctx.context.session?.session.token;
          if (token) {
            await o.db
              .updateTable('auth_sessions')
              .set({ last_strong_auth_at: new Date() })
              .where('token', '=', token)
              .execute();
          }
          return;
        }
        if (ctx.path !== '/sign-in/email') return;
        if (!isAPIError(returned)) await clearAttempts(o.db, emailOf(ctx.body));
        else if (returned.statusCode === 401)
          await recordFailure(o.db, emailOf(ctx.body), new Date());
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // Runs only after the password or passkey was verified, so it reveals nothing.
          before: async (session) => {
            const user = await o.db
              .selectFrom('users')
              .select('status')
              .where('id', '=', session.userId)
              .executeTakeFirst();
            if (!user || !ACTIVE_STATUSES.has(user.status)) {
              throw new APIError('FORBIDDEN', {
                message: 'This account is not active. Contact your college.',
                code: 'ACCOUNT_INACTIVE',
              });
            }
          },
        },
      },
      account: {
        update: {
          // A password the person chose (change or reset) ends the forced first change.
          after: async (account) => {
            if (!('password' in account) || !account.password) return;
            await o.db
              .updateTable('users')
              .set({ must_change_password: false })
              .where('id', '=', account.userId)
              .execute();
          },
        },
      },
    },
  });
}
