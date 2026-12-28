// Every rule in SECURITY.md sections 2 and 3 that the API can prove without a browser.
import { createServer, type Server } from 'node:http';
import { signedSessionToken } from '@praxis/auth';
import { replaceSession } from '../../../packages/auth/src/auth.ts';
import { QUEUES, runWithTenant, type EmailJob } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  closeDbs,
  cookieFrom,
  db,
  newCollege,
  newPerson,
  platformDb,
  signIn,
  startApp,
  strongSession,
  totp,
  type College,
  type Person,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let b: College;

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  // A route that is not open during forced steps, to prove the gates.
  app.router.guarded({
    method: 'GET',
    url: '/api/test-probe',
    permission: 'profile.read',
    handler: async () => ({ ok: true }),
  });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

const me = (college: College, cookie: string) =>
  app.inject(college.host, { method: 'GET', url: '/api/me', cookie });
const probe = (college: College, cookie: string) =>
  app.inject(college.host, { method: 'GET', url: '/api/test-probe', cookie });

/**
 * Codes are accepted one 30-second step either side, and each test uses up to three different
 * steps (t0 - 30 s, t0, t0 + 30 s). Starts with at least 8 s left in the step, so none drifts out.
 */
async function freshStep(): Promise<number> {
  const left = 30_000 - (Date.now() % 30_000);
  if (left < 8_000) await new Promise((done) => setTimeout(done, left + 50));
  return Date.now();
}

/** Sets up an authenticator app in college A from this session, with the code for now. Returns its secret. */
async function enrolTotp(person: Person, cookie: string): Promise<string> {
  const enabled = await app.inject(a.host, {
    method: 'POST',
    url: '/api/auth/two-factor/enable',
    cookie,
    payload: { password: person.password },
  });
  const secret = new URL(enabled.json<{ totpURI: string }>().totpURI).searchParams.get('secret');
  const verified = await app.inject(a.host, {
    method: 'POST',
    url: '/api/auth/two-factor/verify-totp',
    cookie,
    payload: { code: totp(secret ?? '') },
  });
  if (verified.statusCode !== 200) throw new Error(`enrolment failed: ${verified.body}`);
  return secret ?? '';
}

/** Password, then the code for the given moment. Returns the new session's cookie. */
async function signInWithCode(person: Person, secret: string, at: number): Promise<string> {
  const first = await signIn(app, a, person);
  const second = await app.inject(a.host, {
    method: 'POST',
    url: '/api/auth/two-factor/verify-totp',
    cookie: first.cookie,
    payload: { code: totp(secret, at) },
  });
  if (second.statusCode !== 200) throw new Error(`code sign-in failed: ${second.body}`);
  return cookieFrom(second);
}

describe('signing in', () => {
  it('signs in with the right password and knows who is asking', async () => {
    const student = await newPerson(a, 'student');
    const { response, cookie } = await signIn(app, a, student);
    expect(response.statusCode).toBe(200);
    const body = (await me(a, cookie)).json();
    expect(body).toMatchObject({
      email: student.email,
      roles: ['student'],
      permissions: [
        'attendance.scan',
        'catalogue.read',
        'functions.read',
        'journal.export',
        'profile.read',
        'records.read',
        'records.share',
        'records.write',
        'rights.raise',
        'sessions.read',
        'showcase.read',
      ],
    });
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const student = await newPerson(a, 'student');
    const wrong = await signIn(app, a, { email: student.email, password: 'not-the-password' });
    const unknown = await signIn(app, a, {
      email: 'nobody@example.com',
      password: 'not-the-password',
    });
    expect(wrong.response.statusCode).toBe(401);
    expect(unknown.response.statusCode).toBe(401);
    expect(wrong.response.json().message).toBe(unknown.response.json().message);
    expect(wrong.cookie).toBe('');
  });

  it('has no public sign-up', async () => {
    const response = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email: 'self-made@example.com', password: 'a-long-password-1', name: 'Self Made' },
    });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    const made = await runWithTenant(a.id, () =>
      db.selectFrom('users').select('id').where('email', '=', 'self-made@example.com').execute(),
    );
    expect(made).toEqual([]);
  });

  it('keeps the same email in two colleges apart: each signs in only at its own host', async () => {
    const email = `shared-${Date.now()}@example.com`;
    const inA = await newPerson(a, 'student', { email });
    const inB = await newPerson(b, 'professor', { email });
    expect((await signIn(app, a, inB)).response.statusCode).toBe(401);
    const signedIn = await signIn(app, a, inA);
    expect(signedIn.response.statusCode).toBe(200);
    expect((await me(a, signedIn.cookie)).json().roles).toEqual(['student']);
    // College A's session is unknown at college B's host.
    expect((await me(b, signedIn.cookie)).statusCode).toBe(401);
  });

  it('sets a host-only, HttpOnly, SameSite=Lax session cookie', async () => {
    const student = await newPerson(a, 'student');
    const { response } = await signIn(app, a, student);
    const session = response.cookies.find((c) => c.name.endsWith('session_token'));
    expect(session).toMatchObject({
      name: 'praxis.session_token',
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
    });
    expect(session?.domain).toBeUndefined();
  });

  it('uses a __Host- Secure cookie on HTTPS hosts', async () => {
    const secureApp = await startApp({ env: { APP_ENV: 'dev', TEST_API_SECRET: undefined } });
    try {
      const student = await newPerson(a, 'student');
      const response = await secureApp.inject(a.host, {
        method: 'POST',
        url: '/api/auth/sign-in/email',
        payload: { email: student.email, password: student.password },
      });
      const session = response.cookies.find((c) => c.name.endsWith('session_token'));
      expect(session).toMatchObject({
        name: '__Host-praxis.session_token',
        secure: true,
        path: '/',
      });
      expect(session?.domain).toBeUndefined();
    } finally {
      await secureApp.close();
    }
  });
});

describe('failed sign-ins', () => {
  it('delays from the third failure and pauses after five, for unknown emails too', async () => {
    const student = await newPerson(a, 'student');
    for (const email of [student.email, `ghost-${Date.now()}@example.com`]) {
      app.waits.length = 0;
      for (let i = 0; i < 5; i++) {
        expect(
          (await signIn(app, a, { email, password: 'wrong-password-x' })).response.statusCode,
        ).toBe(401);
      }
      expect(app.waits).toEqual([1000, 2000, 4000]);
      const paused = await signIn(app, a, { email, password: 'wrong-password-x' });
      expect(paused.response.statusCode).toBe(429);
      expect(paused.response.json().code).toBe('SIGN_IN_PAUSED');
    }
    // Even the right password waits until the pause ends.
    expect((await signIn(app, a, student)).response.statusCode).toBe(429);
  });

  it('counts parallel guesses one by one: a burst still gets only 5', async () => {
    const student = await newPerson(a, 'student');
    const burst = await Promise.all(
      Array.from({ length: 8 }, () =>
        signIn(app, a, { email: student.email, password: 'wrong-password-x' }),
      ),
    );
    const codes = burst.map((r) => r.response.statusCode).toSorted((x, y) => x - y);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
  });

  it('forgets earlier failures after a successful sign-in', async () => {
    const student = await newPerson(a, 'student');
    await signIn(app, a, { email: student.email, password: 'wrong-password-x' });
    await signIn(app, a, { email: student.email, password: 'wrong-password-x' });
    expect((await signIn(app, a, student)).response.statusCode).toBe(200);
    app.waits.length = 0;
    await signIn(app, a, { email: student.email, password: 'wrong-password-x' });
    expect(app.waits).toEqual([]);
  });
});

describe('account state', () => {
  it('refuses a blocked person, even with the right password, and ends their sessions', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    await platformDb
      .updateTable('users')
      .set({ status: 'blocked' })
      .where('id', '=', student.id)
      .execute();
    expect((await me(a, cookie)).statusCode).toBe(401);
    const again = await signIn(app, a, student);
    expect(again.response.statusCode).toBe(403);
    expect(again.response.json().code).toBe('ACCOUNT_INACTIVE');
  });

  it('forces a new password at first sign-in, then ends the other sessions', async () => {
    const student = await newPerson(a, 'student', { mustChangePassword: true });
    const first = await signIn(app, a, student);
    const second = await signIn(app, a, student);
    expect((await me(a, first.cookie)).json().mustChangePassword).toBe(true);
    expect((await probe(a, first.cookie)).json().error).toBe('password_change_required');

    const changed = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/change-password',
      cookie: first.cookie,
      payload: { currentPassword: student.password, newPassword: 'a-brand-new-password-2026' },
    });
    expect(changed.statusCode).toBe(200);
    const cookie = cookieFrom(changed) || first.cookie;
    expect((await probe(a, cookie)).json()).toEqual({ ok: true });
    expect((await me(a, second.cookie)).statusCode).toBe(401);
  });

  it('refuses the same password as the forced new one', async () => {
    const student = await newPerson(a, 'student', { mustChangePassword: true });
    const { cookie } = await signIn(app, a, student);
    const same = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/change-password',
      cookie,
      payload: { currentPassword: student.password, newPassword: student.password },
    });
    expect(same.statusCode).toBe(400);
    expect(same.json().code).toBe('PASSWORD_UNCHANGED');
    expect((await me(a, cookie)).json().mustChangePassword).toBe(true);
  });

  it('refuses passwords shorter than 12 characters', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    const changed = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/change-password',
      cookie,
      payload: { currentPassword: student.password, newPassword: 'short-pw-11' },
    });
    expect(changed.statusCode).toBe(400);
  });
});

async function age(personId: string, field: 'last_seen_at' | 'created_at', hours: number) {
  await platformDb
    .updateTable('auth_sessions')
    .set({ [field]: new Date(Date.now() - hours * 3_600_000) })
    .where('user_id', '=', personId)
    .execute();
}

describe('session lifetimes', () => {
  it('ends a staff session after 12 idle hours, but not a student session', async () => {
    const professor = await newPerson(a, 'professor');
    const student = await newPerson(a, 'student');
    const staff = await signIn(app, a, professor);
    const pupil = await signIn(app, a, student);
    await age(professor.id, 'last_seen_at', 13);
    await age(student.id, 'last_seen_at', 13);
    expect((await me(a, staff.cookie)).statusCode).toBe(401);
    expect((await me(a, pupil.cookie)).statusCode).toBe(200);
    const left = await platformDb
      .selectFrom('auth_sessions')
      .select('id')
      .where('user_id', '=', professor.id)
      .execute();
    expect(left).toEqual([]);
  });

  it('ends a student session 30 days after sign-in, however active', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    await age(student.id, 'created_at', 30 * 24);
    expect((await me(a, cookie)).statusCode).toBe(401);
  });
});

describe('staff MFA', () => {
  it('makes a professor set up an authenticator before anything else, then asks for it at sign-in', async () => {
    await freshStep();
    const professor = await newPerson(a, 'professor');
    let session = await signIn(app, a, professor);
    expect((await me(a, session.cookie)).json().mfaEnrolmentRequired).toBe(true);
    expect((await probe(a, session.cookie)).json().error).toBe('mfa_enrolment_required');

    const enabled = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/enable',
      cookie: session.cookie,
      payload: { password: professor.password },
    });
    expect(enabled.statusCode).toBe(200);
    const { totpURI, backupCodes } = enabled.json<{ totpURI: string; backupCodes: string[] }>();
    expect(backupCodes.length).toBeGreaterThan(5);
    const secret = new URL(totpURI).searchParams.get('secret') ?? '';
    const verified = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      cookie: session.cookie,
      payload: { code: totp(secret) },
    });
    expect(verified.statusCode).toBe(200);
    session = { response: verified, cookie: cookieFrom(verified) || session.cookie };
    expect((await probe(a, session.cookie)).json()).toEqual({ ok: true });

    // Next time the password alone is not enough.
    const next = await signIn(app, a, professor);
    expect(next.response.json()).toMatchObject({ twoFactorRedirect: true });
    expect((await me(a, next.cookie)).statusCode).toBe(401);
    const second = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      cookie: next.cookie,
      // The next 30-second code: the first one was already used.
      payload: { code: totp(secret, Date.now() + 30_000) },
    });
    expect(second.statusCode).toBe(200);
    const strong = cookieFrom(second);
    expect((await probe(a, strong)).json()).toEqual({ ok: true });
    // That exact session is the one marked as checked.
    const token = signedSessionToken(strong, app.secret) ?? 'none';
    const marked = await platformDb
      .selectFrom('auth_sessions')
      .select('last_strong_auth_at')
      .where('token', '=', token)
      .executeTakeFirstOrThrow();
    expect(marked.last_strong_auth_at).not.toBeNull();
  });

  it('ends password-only sessions when an authenticator is set up, and gates any left unchecked', async () => {
    const t0 = await freshStep();
    const professor = await newPerson(a, 'professor');
    const earlier = await signIn(app, a, professor); // say, an attacker's
    const own = await signIn(app, a, professor);
    const secret = await enrolTotp(professor, own.cookie);
    expect((await me(a, earlier.cookie)).statusCode).toBe(401);

    // A session that never checked the code (a "trusted device" one) waits for it.
    const fresh = await signInWithCode(professor, secret, t0 + 30_000);
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: null })
      .where('user_id', '=', professor.id)
      .execute();
    expect((await me(a, fresh)).json().mfaStepUpRequired).toBe(true);
    expect((await probe(a, fresh)).json().error).toBe('mfa_step_up_required');
    // The code, typed inside the session, clears it.
    const checked = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      cookie: fresh,
      payload: { code: totp(secret, t0 - 30_000) },
    });
    expect(checked.statusCode).toBe(200);
    expect((await probe(a, fresh)).json()).toEqual({ ok: true });
  });

  it('signs in with a backup code once, and never twice with the same code', async () => {
    const professor = await newPerson(a, 'professor');
    const { cookie } = await signIn(app, a, professor);
    const enabled = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/enable',
      cookie,
      payload: { password: professor.password },
    });
    const { totpURI, backupCodes } = enabled.json<{ totpURI: string; backupCodes: string[] }>();
    await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      cookie,
      payload: { code: totp(new URL(totpURI).searchParams.get('secret') ?? '') },
    });
    const code = backupCodes[0] ?? '';
    const withBackup = async () => {
      const first = await signIn(app, a, professor);
      return app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/two-factor/verify-backup-code',
        cookie: first.cookie,
        payload: { code },
      });
    };
    const used = await withBackup();
    expect(used.statusCode).toBe(200);
    expect((await probe(a, cookieFrom(used))).json()).toEqual({ ok: true });
    expect((await withBackup()).statusCode).toBe(401);
  });

  it('locks codes typed inside a session after 5 wrong ones, even the right one', async () => {
    const t0 = await freshStep();
    const professor = await newPerson(a, 'professor');
    const { cookie } = await signIn(app, a, professor);
    const secret = await enrolTotp(professor, cookie);
    const session = await signInWithCode(professor, secret, t0 + 30_000);
    const typed = (code: string) =>
      app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/two-factor/verify-totp',
        cookie: session,
        payload: { code },
      });
    for (let i = 0; i < 5; i++) expect((await typed('000000')).statusCode).toBe(401);
    const locked = await typed(totp(secret, t0 - 30_000));
    expect(locked.statusCode).toBe(429);
    expect(locked.json().code).toBe('CODES_PAUSED');
  });

  it('does not ask students for MFA', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    expect((await probe(a, cookie)).json()).toEqual({ ok: true });
  });

  it('offers passkeys bound to the exact host, with fingerprint or face required', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    const options = await app.inject(a.host, {
      method: 'GET',
      url: '/api/auth/passkey/generate-register-options',
      cookie,
    });
    expect(options.statusCode).toBe(200);
    expect(options.json()).toMatchObject({
      rp: { id: a.host },
      authenticatorSelection: { userVerification: 'required' },
    });
  });
});

describe('second factors', () => {
  // Staff sessions are already stopped by the step-up gate (see "auth endpoints"); students have
  // no gate, so this rule is what protects their factors.
  it('once an account has a passkey, a password-only session cannot add or swap factors, nor an old one remove them', async () => {
    const student = await newPerson(a, 'student');
    // A passkey from an earlier enrolment. Its key is never used here.
    const { id: passkeyId } = await platformDb
      .insertInto('auth_passkeys')
      .values({
        tenant_id: a.id,
        user_id: student.id,
        public_key: 'unused',
        credential_id: `cred-${student.id}`,
        counter: 0,
        device_type: 'singleDevice',
        backed_up: false,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const { cookie } = await signIn(app, a, student);
    const attempts = [
      app.inject(a.host, {
        method: 'GET',
        url: '/api/auth/passkey/generate-register-options',
        cookie,
      }),
      app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/two-factor/enable',
        cookie,
        payload: { password: student.password },
      }),
    ];
    for (const response of await Promise.all(attempts)) {
      expect(response.statusCode).toBe(403);
      expect(response.json().code).toBe('STRONG_AUTH_REQUIRED');
    }
    const remove = (session: string) =>
      app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/passkey/delete-passkey',
        cookie: session,
        payload: { id: passkeyId },
      });
    const left = () =>
      platformDb.selectFrom('auth_passkeys').select('id').where('id', '=', passkeyId).execute();
    await age(student.id, 'created_at', 11 / 60);
    const stale = await remove(cookie);
    expect(stale.statusCode).toBe(403);
    expect(stale.json().code).toBe('STRONG_AUTH_REQUIRED');
    expect(await left()).toHaveLength(1);
    // A password sign-in in the last 10 minutes can: a student can remove a passkey someone else
    // added. (Staff cannot: a new staff session must pass the check first, which also makes the
    // session one that passed a check.)
    const fresh = await signIn(app, a, student);
    expect((await remove(fresh.cookie)).statusCode).toBe(200);
    expect(await left()).toEqual([]);
  });

  it("lists only the person's own passkeys and removes one after a check, never another person's", async () => {
    const t0 = await freshStep();
    const professor = await newPerson(a, 'professor');
    const other = await newPerson(a, 'professor');
    const passkey = (userId: string) =>
      platformDb
        .insertInto('auth_passkeys')
        .values({
          tenant_id: a.id,
          user_id: userId,
          public_key: 'unused',
          credential_id: `cred-${userId}`,
          counter: 0,
          device_type: 'singleDevice',
          backed_up: false,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    const { cookie } = await signIn(app, a, professor);
    const secret = await enrolTotp(professor, cookie);
    const session = await signInWithCode(professor, secret, t0 + 30_000);
    const [mine, theirs] = await Promise.all([passkey(professor.id), passkey(other.id)]);
    const listed = await call('GET', '/passkey/list-user-passkeys', session);
    expect(listed.json<{ id: string }[]>().map((p) => p.id)).toEqual([mine.id]);
    const refused = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/passkey/delete-passkey',
      cookie: session,
      payload: { id: theirs.id },
    });
    expect(refused.statusCode).toBeGreaterThanOrEqual(400);
    const removed = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/passkey/delete-passkey',
      cookie: session,
      payload: { id: mine.id },
    });
    expect(removed.statusCode).toBe(200);
    const leftOver = await platformDb
      .selectFrom('auth_passkeys')
      .select('id')
      .where('id', 'in', [mine.id, theirs.id])
      .execute();
    expect(leftOver.map((p) => p.id)).toEqual([theirs.id]);
  });
});

describe('staff set-up and the check', () => {
  it('a new staff member who waits past 10 minutes is told to sign in again, and can sign out', async () => {
    const professor = await newPerson(a, 'professor');
    const { cookie } = await signIn(app, a, professor);
    await age(professor.id, 'created_at', 11 / 60);
    const passkey = await call('GET', '/passkey/generate-register-options', cookie);
    expect(passkey.json().code).toBe('STRONG_AUTH_REQUIRED');
    const app2fa = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/enable',
      cookie,
      payload: { password: professor.password },
    });
    expect(app2fa.json().code).toBe('STRONG_AUTH_REQUIRED');
    // The forced screen offers Sign out; signing in again gives a fresh 10 minutes.
    expect((await call('POST', '/sign-out', cookie)).statusCode).toBe(200);
    expect((await me(a, cookie)).statusCode).toBe(401);
  });

  it('a password change asks staff for the check again, so an open old session cannot take the account', async () => {
    // A passkey-only professor whose session passed its check 11 minutes ago, left open; someone
    // who knows the password changes it from there.
    const professor = await newPerson(a, 'professor');
    const { id: passkeyId } = await platformDb
      .insertInto('auth_passkeys')
      .values({
        tenant_id: a.id,
        user_id: professor.id,
        public_key: 'unused',
        credential_id: `cred-${professor.id}`,
        counter: 0,
        device_type: 'singleDevice',
        backed_up: false,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const { cookie } = await signIn(app, a, professor);
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', professor.id)
      .execute();
    expect((await probe(a, cookie)).json()).toEqual({ ok: true });
    // The open session itself cannot remove the passkey: its check is not recent, and it is not
    // a fresh password sign-in that never passed one.
    const fromOld = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/passkey/delete-passkey',
      cookie,
      payload: { id: passkeyId },
    });
    expect(fromOld.json().code).toBe('STRONG_AUTH_REQUIRED');
    const changed = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/change-password',
      cookie,
      payload: { currentPassword: professor.password, newPassword: 'taken-over-password-1' },
    });
    expect(changed.statusCode).toBe(200);
    const fresh = cookieFrom(changed);
    expect((await probe(a, fresh)).json().error).toBe('mfa_step_up_required');
    const removal = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/passkey/delete-passkey',
      cookie: fresh,
      payload: { id: passkeyId },
    });
    expect(removal.statusCode).toBe(403);
    const left = await platformDb
      .selectFrom('auth_passkeys')
      .select('id')
      .where('id', '=', passkeyId)
      .execute();
    expect(left).toHaveLength(1);
  });

  it('a forced new password for staff: new password, then the check again, then in', async () => {
    const t0 = await freshStep();
    const professor = await newPerson(a, 'professor');
    const { cookie } = await signIn(app, a, professor);
    const secret = await enrolTotp(professor, cookie);
    const session = await signInWithCode(professor, secret, t0 + 30_000);
    // As after a one-time password from the principal.
    await platformDb
      .updateTable('users')
      .set({ must_change_password: true })
      .where('id', '=', professor.id)
      .execute();
    expect((await probe(a, session)).json().error).toBe('password_change_required');
    const changed = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/change-password',
      cookie: session,
      payload: { currentPassword: professor.password, newPassword: 'a-new-staff-password-1' },
    });
    const next = cookieFrom(changed);
    expect((await probe(a, next)).json().error).toBe('mfa_step_up_required');
    const checked = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      cookie: next,
      payload: { code: totp(secret, t0 - 30_000) },
    });
    expect(checked.statusCode).toBe(200);
    expect((await probe(a, next)).json()).toEqual({ ok: true });
  });

  it('locks codes at sign-in after 5 wrong ones in a row', async () => {
    const t0 = await freshStep();
    const professor = await newPerson(a, 'professor');
    const { cookie } = await signIn(app, a, professor);
    const secret = await enrolTotp(professor, cookie);
    const attempt = await signIn(app, a, professor);
    const typed = (code: string) =>
      app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/two-factor/verify-totp',
        cookie: attempt.cookie,
        payload: { code },
      });
    for (let i = 0; i < 5; i++) expect((await typed('000000')).statusCode).toBe(401);
    const locked = await typed(totp(secret, t0 + 30_000));
    expect(locked.statusCode).toBe(429);
    expect(locked.json().code).toBe('ACCOUNT_TEMPORARILY_LOCKED');
  });

  it('a backup code passes the check inside a session', async () => {
    const professor = await newPerson(a, 'professor');
    const { cookie } = await signIn(app, a, professor);
    const enabled = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/enable',
      cookie,
      payload: { password: professor.password },
    });
    const { totpURI, backupCodes } = enabled.json<{ totpURI: string; backupCodes: string[] }>();
    const verified = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      cookie,
      payload: { code: totp(new URL(totpURI).searchParams.get('secret') ?? '') },
    });
    const session = cookieFrom(verified);
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: null })
      .where('user_id', '=', professor.id)
      .execute();
    expect((await probe(a, session)).json().error).toBe('mfa_step_up_required');
    const checked = await call('POST', '/two-factor/verify-backup-code', session);
    expect(checked.statusCode).toBeGreaterThanOrEqual(400); // no code sent
    const withCode = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-backup-code',
      cookie: session,
      payload: { code: backupCodes[0] },
    });
    expect(withCode.statusCode).toBe(200);
    expect((await probe(a, session)).json()).toEqual({ ok: true });
  });
});

const call = (method: 'GET' | 'POST', path: string, cookie: string) =>
  app.inject(a.host, {
    method,
    url: `/api/auth${path}`,
    cookie,
    ...(method === 'POST' ? { payload: {} } : {}),
  });

describe('auth endpoints', () => {
  it('serves only the endpoints the app uses', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    for (const [method, path] of [
      ['POST', '/update-user'],
      ['GET', '/list-sessions'],
      ['GET', '/get-session'],
      ['POST', '/revoke-sessions'],
      ['POST', '/sign-out/../update-user'],
      // The library's own reset link carries the token in the query string; ours uses the fragment.
      ['GET', '/reset-password/some-token?callbackURL=%2F'],
    ] as const) {
      expect((await call(method, path, cookie)).statusCode, `${method} ${path}`).toBe(404);
    }
  });

  it('allows only the step that is due while a forced step is pending', async () => {
    const newcomer = await newPerson(a, 'student', { mustChangePassword: true });
    const first = await signIn(app, a, newcomer);
    const early = await call('GET', '/passkey/generate-register-options', first.cookie);
    expect(early.statusCode).toBe(403);
    expect(early.json().error).toBe('password_change_required');

    // A staff session waiting for its passkey check cannot change the password or the factors.
    const professor = await newPerson(a, 'professor');
    await platformDb
      .insertInto('auth_passkeys')
      .values({
        tenant_id: a.id,
        user_id: professor.id,
        public_key: 'unused',
        credential_id: `cred-${professor.id}`,
        counter: 0,
        device_type: 'singleDevice',
        backed_up: false,
      })
      .execute();
    const { cookie } = await signIn(app, a, professor);
    const change = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/change-password',
      cookie,
      payload: { currentPassword: professor.password, newPassword: 'taken-over-password-1' },
    });
    expect(change.statusCode).toBe(403);
    expect(change.json().error).toBe('mfa_step_up_required');
    for (const [method, path] of [
      ['GET', '/passkey/generate-register-options'],
      ['POST', '/two-factor/enable'],
    ] as const) {
      const refused = await call(method, path, cookie);
      expect(refused.json().error, `${method} ${path}`).toBe('mfa_step_up_required');
    }
    expect((await call('GET', '/passkey/generate-authenticate-options', cookie)).statusCode).toBe(
      200,
    );
  });

  it('asks a staff session for its factor before a forced new password', async () => {
    // As after a one-time password: whoever reads it still needs the factor.
    const professor = await newPerson(a, 'professor', { mustChangePassword: true });
    await platformDb
      .insertInto('auth_passkeys')
      .values({
        tenant_id: a.id,
        user_id: professor.id,
        public_key: 'unused',
        credential_id: `cred-${professor.id}`,
        counter: 0,
        device_type: 'singleDevice',
        backed_up: false,
      })
      .execute();
    const { cookie } = await signIn(app, a, professor);
    expect((await probe(a, cookie)).json().error).toBe('mfa_step_up_required');
    const change = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/change-password',
      cookie,
      payload: { currentPassword: professor.password, newPassword: 'taken-over-password-1' },
    });
    expect(change.json().error).toBe('mfa_step_up_required');
  });
});

describe('sessions', () => {
  it('lists and ends sessions without tokens, however old the session is; an old one cannot add a passkey', async () => {
    const student = await newPerson(a, 'student');
    const phone = await signIn(app, a, student);
    const laptop = await signIn(app, a, student);
    await age(student.id, 'created_at', 48);
    const listed = await app.inject(a.host, {
      method: 'GET',
      url: '/api/me/sessions',
      cookie: laptop.cookie,
    });
    expect(listed.statusCode).toBe(200);
    const sessions = listed.json<{ id: string; current: boolean }[]>();
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(listed.body).not.toContain(signedSessionToken(phone.cookie, app.secret) ?? 'none');

    const options = await app.inject(a.host, {
      method: 'GET',
      url: '/api/auth/passkey/generate-register-options',
      cookie: laptop.cookie,
    });
    // A first passkey needs a password sign-in from the last 10 minutes: not a forgotten session.
    expect(options.statusCode).toBe(403);
    expect(options.json().code).toBe('STRONG_AUTH_REQUIRED');

    const ended = await app.inject(a.host, {
      method: 'POST',
      url: '/api/me/sessions/sign-out-others',
      cookie: laptop.cookie,
    });
    expect(ended.json()).toEqual({ ended: 1 });
    expect((await me(a, phone.cookie)).statusCode).toBe(401);
    expect((await me(a, laptop.cookie)).statusCode).toBe(200);
  });

  it('keys the rate limit only on a session cookie we signed', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    expect(signedSessionToken(cookie, app.secret)).toMatch(/^\w+$/);
    expect(signedSessionToken(cookie, 'another-secret-another-secret-00')).toBeNull();
    expect(signedSessionToken('praxis.session_token=made-up.c2lnbmF0dXJl', app.secret)).toBeNull();
  });

  it('counts a college’s shared address by fixed windows, so steady use never locks it out (found 10 Dec 2026)', async () => {
    const from = '203.0.113.77';
    // Sign-in is limited to 200 in 15 minutes per address; what is no email is refused at once.
    // Another each time: one email has a lower limit of its own.
    let asked = 0;
    const ask = async () => {
      const { statusCode } = await app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/sign-in/email',
        remoteAddress: from,
        payload: { email: `x${(asked += 1)}`, password: 'y' },
      });
      return statusCode === 429 ? 'limited' : 'answered';
    };
    const many = async (n: number) => {
      const answers = [];
      for (let i = 0; i < n; i++) answers.push(await ask());
      return answers.filter((x) => x === 'limited').length;
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const start = Date.now();
      const at = (minutes: number) => vi.setSystemTime(start + minutes * 60_000);
      expect(await many(100)).toBe(0);
      at(10);
      expect(await many(100)).toBe(0);
      expect(await many(1)).toBe(1); // the 201st in one window
      at(16);
      expect(await many(200)).toBe(0); // the window ended, though the address was never quiet
      expect(await many(1)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('host spelling', () => {
  it('knows a college only by its own lower-case host, and with no port behind the tunnel', async () => {
    const upper = await app.inject(a.host.toUpperCase(), { method: 'GET', url: '/api/bootstrap' });
    expect(upper.statusCode).toBe(404);
    const dev = await startApp({ env: { APP_ENV: 'dev', TEST_API_SECRET: undefined } });
    try {
      const ported = await dev.inject(`${a.host}:8443`, { method: 'GET', url: '/api/bootstrap' });
      expect(ported.statusCode).toBe(404);
      expect((await dev.inject(a.host, { method: 'GET', url: '/api/bootstrap' })).statusCode).toBe(
        200,
      );
    } finally {
      await dev.close();
    }
  });
});

const requestReset = (college: College, email: string) =>
  app.inject(college.host, {
    method: 'POST',
    url: '/api/auth/request-password-reset',
    payload: { email },
  });
const reset = (college: College, token: string, newPassword: string) =>
  app.inject(college.host, {
    method: 'POST',
    url: '/api/auth/reset-password',
    payload: { token, newPassword },
  });
/** The reset token the library asked us to email to this person, last first. */
async function tokenFor(person: Person): Promise<string> {
  await app.noticesQueued();
  const notice = app.notices.findLast((n) => n.kind === 'password_reset' && n.userId === person.id);
  if (notice?.kind !== 'password_reset') throw new Error('no reset notice');
  return notice.token;
}
const emails = (person: Person, template: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('email_messages')
      .select(['id', 'status', 'requested_by'])
      .where('user_id', '=', person.id)
      .where('template', '=', template)
      .execute(),
  );

/** The audit entries about this person's own sign-in factors. */
const audited = async (person: Person) =>
  (
    await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('action')
        .where('entity_id', '=', person.id)
        .where('action', 'like', 'pass%')
        .orderBy('at')
        .execute(),
    )
  ).map((row) => row.action);

describe('password reset by email (J1.10)', () => {
  it('emails a link that sets a new password once, ends every session, and says so', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    expect((await requestReset(a, student.email)).statusCode).toBe(200);
    const token = await tokenFor(student);
    const [queued] = await emails(student, 'password_reset');
    expect(queued).toMatchObject({ status: 'queued', requested_by: student.id });

    // Neither the database nor the job holds the token: the row has its hash, the job a sealed copy.
    const stored = await runWithTenant(a.id, () =>
      db
        .selectFrom('auth_verifications')
        .select('identifier')
        .where('value', '=', student.id)
        .execute(),
    );
    expect(stored.map((v) => v.identifier).join()).not.toContain(token);
    const [job] = await app.queue.findJobs<EmailJob>(QUEUES.email, {
      data: { emailId: queued?.id ?? 'none' },
    });
    expect(job?.data.token).toMatch(/^[\w-]{40,}$/);
    expect(JSON.stringify(job?.data)).not.toContain(token);

    const newPassword = `new-${student.password}`;
    expect((await reset(a, token, newPassword)).statusCode).toBe(200);
    expect((await me(a, cookie)).statusCode).toBe(401);
    expect((await signIn(app, a, student)).response.statusCode).toBe(401);
    expect((await signIn(app, a, { ...student, password: newPassword })).response.statusCode).toBe(
      200,
    );
    // Once only.
    expect((await reset(a, token, `again-${newPassword}`)).statusCode).toBe(400);
    await app.noticesQueued();
    expect(await emails(student, 'password_changed')).toHaveLength(1);
    expect(await audited(student)).toEqual(['password.reset']);
  });

  it('answers an unknown address exactly as a known one, and emails no one', async () => {
    const student = await newPerson(a, 'student');
    const before = app.notices.length;
    const unknown = await requestReset(a, 'nobody-synthetic@example.com');
    const known = await requestReset(a, student.email);
    expect(unknown.statusCode).toBe(known.statusCode);
    expect(unknown.json()).toEqual(known.json());
    await app.noticesQueued();
    expect(app.notices.slice(before).map((n) => n.userId)).toEqual([student.id]);
  });

  it('sends no link to a blocked or invited person, and at most 3 an hour to anyone', async () => {
    const blocked = await newPerson(a, 'student');
    const invited = await newPerson(a, 'student');
    await runWithTenant(a.id, async () => {
      await db
        .updateTable('users')
        .set({ status: 'blocked' })
        .where('id', '=', blocked.id)
        .execute();
      await db
        .updateTable('users')
        .set({ status: 'invited' })
        .where('id', '=', invited.id)
        .execute();
    });
    await requestReset(a, blocked.email);
    await requestReset(a, invited.email);
    const student = await newPerson(a, 'student');
    for (let i = 0; i < 4; i += 1) await requestReset(a, student.email);
    await app.noticesQueued();
    expect(await emails(blocked, 'password_reset')).toEqual([]);
    expect(await emails(invited, 'password_reset')).toEqual([]);
    expect(await emails(student, 'password_reset')).toHaveLength(3);
  });

  it("works only at the person's own college", async () => {
    const student = await newPerson(a, 'student');
    await requestReset(a, student.email);
    const token = await tokenFor(student);
    expect((await reset(b, token, `new-${student.password}`)).statusCode).toBe(400);
    expect((await signIn(app, a, student)).response.statusCode).toBe(200);
  });

  it('tells a person when their password is changed', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    const changed = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/change-password',
      cookie,
      payload: { currentPassword: student.password, newPassword: `new-${student.password}` },
    });
    expect(changed.statusCode).toBe(200);
    await app.noticesQueued();
    expect(await emails(student, 'password_changed')).toHaveLength(1);
    expect(await audited(student)).toEqual(['password.changed']);
  });
});

describe('breach check', () => {
  it('refuses a new password found in known breaches, sending only 5 hash characters', async () => {
    const checked = await startApp({ auth: { breachCheck: true } });
    const asked: string[] = [];
    const realFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith('https://api.pwnedpasswords.com/range/')) return realFetch(input, init);
      asked.push(url);
      // Pretend every suffix with this prefix is breached: answer with the real suffix.
      const sha1 = (await import('node:crypto'))
        .createHash('sha1')
        .update('breached-password-2026')
        .digest('hex')
        .toUpperCase();
      return new Response(`${sha1.slice(5)}:12345\r\n`, { status: 200 });
    });
    try {
      const student = await newPerson(a, 'student');
      const { cookie } = await signIn(checked, a, student);
      const changed = await checked.inject(a.host, {
        method: 'POST',
        url: '/api/auth/change-password',
        cookie,
        payload: { currentPassword: student.password, newPassword: 'breached-password-2026' },
      });
      expect(changed.statusCode).toBe(400);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatch(/\/range\/[0-9A-F]{5}$/);
    } finally {
      spy.mockRestore();
      await checked.close();
    }
  });
});

const signInWith = (email: string, password: string, cookie?: string) =>
  app.inject(a.host, {
    method: 'POST',
    url: '/api/auth/sign-in/email',
    payload: { email, password },
    ...(cookie ? { cookie } : {}),
  });
/** The known-device cookie a sign-in set, as a Cookie header. */
const knownDeviceOf = (response: { cookies: { name: string; value: string }[] }) => {
  const found = response.cookies.find((c) => c.name.endsWith('known_device'));
  if (!found) throw new Error('no known-device cookie');
  return `${found.name}=${found.value}`;
};

describe('limits a campus shares (audit A28)', () => {
  it('lets no one use up the address’s code limit without a cookie we signed, and counts each holder on its own', async () => {
    const from = '203.0.113.92';
    const code = (cookie?: string) =>
      app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/two-factor/verify-totp',
        remoteAddress: from,
        payload: { code: '000000' },
        ...(cookie ? { cookie } : {}),
      });
    for (let i = 0; i < 205; i++)
      expect(
        (await code(i % 2 ? 'praxis.two_factor=made-up.c2lnbmF0dXJl' : undefined)).statusCode,
      ).toBe(401);
    // A student looping wrong codes in their own session is stopped on their own.
    const student = await newPerson(a, 'student');
    const own = (await signIn(app, a, student)).cookie;
    const answers = [];
    for (let i = 0; i < 40; i++) answers.push((await code(own)).statusCode);
    expect(answers.at(-1)).toBe(429);

    const t0 = await freshStep();
    const professor = await newPerson(a, 'professor');
    const secret = await enrolTotp(professor, (await signIn(app, a, professor)).cookie);
    const password = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/sign-in/email',
      remoteAddress: from,
      payload: { email: professor.email, password: professor.password },
    });
    const second = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      remoteAddress: from,
      cookie: cookieFrom(password),
      payload: { code: totp(secret, t0 + 30_000) },
    });
    expect(second.statusCode).toBe(200);
  });

  it('counts password changes per session, and no passkey, reset or sign-out request per address', async () => {
    const from = '203.0.113.93';
    const send = (method: 'GET' | 'POST', path: string, payload?: object, cookie?: string) =>
      app.inject(a.host, {
        method,
        url: `/api/auth/${path}`,
        remoteAddress: from,
        ...(payload ? { payload } : {}),
        ...(cookie ? { cookie } : {}),
      });
    const body = { currentPassword: 'x', newPassword: 'y' };
    for (let i = 0; i < 205; i++)
      expect((await send('POST', 'change-password', body)).statusCode).toBe(401);
    const answers = new Set<number>();
    for (let i = 0; i < 105; i++) {
      answers.add((await send('GET', 'passkey/generate-authenticate-options')).statusCode);
      answers.add((await send('GET', 'passkey/list-user-passkeys')).statusCode);
      answers.add((await send('POST', 'sign-out', {})).statusCode);
      answers.add(
        (
          await send('POST', 'reset-password', {
            token: 'made-up',
            newPassword: 'a-new-password-for-2026',
          })
        ).statusCode,
      );
    }
    expect(answers).not.toContain(429);
    // Someone else at the same address still changes their password; one session guessing stops.
    const student = await newPerson(a, 'student');
    const own = (await signIn(app, a, student)).cookie;
    for (let i = 0; i < 30; i++) await send('POST', 'change-password', body, own);
    expect((await send('POST', 'change-password', body, own)).statusCode).toBe(429);
    const other = await newPerson(a, 'student');
    const changed = await send(
      'POST',
      'change-password',
      { currentPassword: other.password, newPassword: 'a-new-password-for-2026' },
      (await signIn(app, a, other)).cookie,
    );
    expect(changed.statusCode).toBe(200);
  });

  it('gives the app’s start its own allowance per address, well above the API’s', async () => {
    const from = '203.0.113.91';
    const limited = [];
    for (let i = 0; i < 1_210; i++) {
      const boot = await app.inject(a.host, {
        method: 'GET',
        url: '/api/bootstrap',
        remoteAddress: from,
      });
      if (boot.statusCode === 429) limited.push(i);
    }
    expect(limited).toEqual([]);
  });
});

describe('a sign-in paused by someone else (audit A27)', () => {
  const wrong = 'wrong-password-x';
  const attempt = signInWith;
  const pause = async (email: string) => {
    for (let i = 0; i < 5; i++) await attempt(email, wrong);
    expect((await attempt(email, wrong)).statusCode).toBe(429);
  };

  it('is lifted by a reset link and by a one-time password', async () => {
    const student = await newPerson(a, 'student');
    await pause(student.email);
    expect((await requestReset(a, student.email)).statusCode).toBe(200);
    expect((await reset(a, await tokenFor(student), 'a-new-password-2026')).statusCode).toBe(200);
    expect((await attempt(student.email, 'a-new-password-2026')).statusCode).toBe(200);

    await pause(student.email);
    const boss = await strongSession(app, a, await newPerson(a, 'principal'));
    const given = await app.inject(a.host, {
      method: 'POST',
      url: `/api/people/${student.id}/one-time-password`,
      cookie: boss,
    });
    expect(given.statusCode).toBe(200);
    const { oneTimePassword } = given.json<{ oneTimePassword: string }>();
    expect((await attempt(student.email, oneTimePassword)).statusCode).toBe(200);
  });

  it('lets a device that signed in to the account before through, with a count of its own', async () => {
    const professor = await newPerson(a, 'professor');
    const own = knownDeviceOf(await attempt(professor.email, professor.password));
    const student = await newPerson(a, 'student');
    const theirs = knownDeviceOf(await attempt(student.email, student.password));
    await pause(professor.email);

    // A device known for another account is no way past the pause, even with the right password.
    expect((await attempt(professor.email, professor.password, theirs)).statusCode).toBe(429);
    // The professor's own device signs in.
    expect((await attempt(professor.email, professor.password, own)).statusCode).toBe(200);
    // Others are still paused.
    expect((await attempt(professor.email, wrong)).statusCode).toBe(429);
    // Wrong passwords from the known device are counted for it, and pause it too.
    for (let i = 0; i < 5; i++)
      expect((await attempt(professor.email, wrong, own)).statusCode).toBe(401);
    expect((await attempt(professor.email, professor.password, own)).statusCode).toBe(429);
  });

  it('knows the device that reset the password, whatever is guessed elsewhere right after', async () => {
    const student = await newPerson(a, 'student');
    await requestReset(a, student.email);
    const password = 'a-new-password-for-2026';
    const done = await reset(a, await tokenFor(student), password);
    expect(done.statusCode).toBe(200);
    const own = knownDeviceOf(done);
    await pause(student.email);
    expect((await attempt(student.email, password)).statusCode).toBe(429);
    expect((await attempt(student.email, password, own)).statusCode).toBe(200);
  });

  it('forgets the devices of a password that was replaced', async () => {
    const student = await newPerson(a, 'student');
    const first = await attempt(student.email, student.password);
    const device = first.cookies.find((c) => c.name.endsWith('known_device'));
    const boss = await strongSession(app, a, await newPerson(a, 'principal'));
    const given = await app.inject(a.host, {
      method: 'POST',
      url: `/api/people/${student.id}/one-time-password`,
      cookie: boss,
    });
    const { oneTimePassword } = given.json<{ oneTimePassword: string }>();
    await pause(student.email);
    expect(
      (await attempt(student.email, oneTimePassword, `${device?.name}=${device?.value}`))
        .statusCode,
    ).toBe(429);
  });
});

describe('Turnstile', () => {
  let stub: Server;
  let verifyUrl = '';
  beforeAll(async () => {
    // Stands in for Cloudflare: "pass" passes on the college's host, "elsewhere" passes on another
    // site (what Cloudflare's test keys always answer: example.com), anything else fails.
    stub = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const token =
          new URLSearchParams(body).get('response') ?? JSON.parse(body || '{}').response;
        res.setHeader('content-type', 'application/json');
        const success = token === 'pass' || token === 'elsewhere';
        const hostname = token === 'elsewhere' ? 'example.com' : a.host;
        res.end(JSON.stringify({ success, hostname }));
      });
    });
    await new Promise<void>((done) => stub.listen(0, '127.0.0.1', done));
    const address = stub.address();
    if (!address || typeof address === 'string') throw new Error('stub has no port');
    verifyUrl = `http://127.0.0.1:${address.port}/verify`;
  });
  afterAll(() => new Promise<void>((done) => stub.close(() => done())));

  it('gives the page the site key outside the PC, so it shows the widget', async () => {
    const siteKey = '0x4AAAAAAAsynthetic';
    const dev = await startApp({
      env: { APP_ENV: 'dev', TEST_API_SECRET: undefined, TURNSTILE_SITE_KEY: siteKey },
    });
    try {
      const boot = await dev.inject(a.host, { method: 'GET', url: '/api/bootstrap' });
      expect(boot.json()).toMatchObject({ captchaSiteKey: siteKey });
      const local = await app.inject(a.host, { method: 'GET', url: '/api/bootstrap' });
      expect(local.json()).toMatchObject({ captchaSiteKey: null });
    } finally {
      await dev.close();
    }
  });

  it('checks the widget token on asking for a reset link', async () => {
    const guarded = await startApp({
      auth: { turnstile: { secretKey: 'test-secret', verifyUrl } },
    });
    try {
      const student = await newPerson(a, 'student');
      const ask = (token?: string) =>
        guarded.inject(a.host, {
          method: 'POST',
          url: '/api/auth/request-password-reset',
          payload: { email: student.email },
          headers: token ? { 'x-captcha-response': token } : {},
        });
      expect((await ask()).statusCode).toBe(400);
      expect((await ask('pass')).statusCode).toBe(200);
    } finally {
      await guarded.close();
    }
  });

  it('checks the widget token on sign-in', async () => {
    const guarded = await startApp({
      auth: { turnstile: { secretKey: '0x4AAAAAAAsynthetic-secret', verifyUrl } },
    });
    try {
      const student = await newPerson(a, 'student');
      const attempt = (token?: string) =>
        guarded.inject(a.host, {
          method: 'POST',
          url: '/api/auth/sign-in/email',
          payload: { email: student.email, password: student.password },
          headers: token ? { 'x-captcha-response': token } : {},
        });
      expect((await attempt()).statusCode).toBe(400);
      expect((await attempt('fail')).statusCode).toBeGreaterThanOrEqual(400);
      expect((await attempt('pass')).statusCode).toBe(200);
      // A token made on another site is refused, so it cannot be carried over from one.
      expect((await attempt('elsewhere')).statusCode).toBe(403);
    } finally {
      await guarded.close();
    }
  });

  it('counts only requests whose token passed against the address’s sign-in limit (audit A28)', async () => {
    const guarded = await startApp({
      auth: { turnstile: { secretKey: 'test-secret', verifyUrl } },
    });
    try {
      const from = '203.0.113.90';
      const student = await newPerson(a, 'student');
      const attempt = (token?: string) =>
        guarded.inject(a.host, {
          method: 'POST',
          url: '/api/auth/sign-in/email',
          remoteAddress: from,
          payload: { email: student.email, password: student.password },
          headers: token ? { 'x-captcha-response': token } : {},
        });
      // A flood with no token or a failing one, from the campus's one address.
      for (let i = 0; i < 205; i++) {
        const refused = await attempt(i % 5 === 0 ? 'fail' : undefined);
        expect([400, 403]).toContain(refused.statusCode);
      }
      expect((await attempt('pass')).statusCode).toBe(200);
    } finally {
      await guarded.close();
    }
  });

  it("lets Cloudflare's test keys through on dev, whose answers always name example.com", async () => {
    const guarded = await startApp({
      auth: { turnstile: { secretKey: '1x0000000000000000000000000000000AA', verifyUrl } },
    });
    try {
      const student = await newPerson(a, 'student');
      const attempt = await guarded.inject(a.host, {
        method: 'POST',
        url: '/api/auth/sign-in/email',
        payload: { email: student.email, password: student.password },
        headers: { 'x-captcha-response': 'elsewhere' },
      });
      expect(attempt.statusCode).toBe(200);
    } finally {
      await guarded.close();
    }
  });
});

const verifyCode = (cookie: string, code: string) =>
  app.inject(a.host, {
    method: 'POST',
    url: '/api/auth/two-factor/verify-totp',
    cookie,
    payload: { code },
  });

describe('sign-in hardening (ASVS review, 6 Dec 2026)', () => {
  it('takes an authenticator code once: not again at sign-in, inside a session, or twice at once (V6.5.1)', async () => {
    const t0 = await freshStep();
    const professor = await newPerson(a, 'professor');
    const first = await signIn(app, a, professor);
    // Set-up uses the code for now.
    const secret = await enrolTotp(professor, first.cookie);
    const used = totp(secret, t0);

    // At sign-in: the same code again is refused, and opens nothing, not even a "trusted device"
    // asked for alongside it (review, 6 Dec 2026).
    const again = await signIn(app, a, professor);
    const refused = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      cookie: again.cookie,
      payload: { code: used, trustDevice: true },
    });
    expect(refused.statusCode).toBe(401);
    expect(refused.json<{ code: string }>().code).toBe('CODE_ALREADY_USED');
    const leftover = [again.cookie, cookieFrom(refused)].filter(Boolean).join('; ');
    expect((await me(a, leftover)).statusCode).toBe(401);
    const next = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/sign-in/email',
      cookie: leftover,
      payload: { email: professor.email, password: professor.password },
    });
    expect(next.json()).toMatchObject({ twoFactorRedirect: true });

    // The next code works once; inside the session it is not taken a second time.
    const strong = await signInWithCode(professor, secret, t0 + 30_000);
    const inside = await verifyCode(strong, totp(secret, t0 + 30_000));
    expect(inside.json<{ code: string }>().code).toBe('CODE_ALREADY_USED');

    // Two sign-ins racing with one unused code: one gets in.
    const [x, y] = await Promise.all([signIn(app, a, professor), signIn(app, a, professor)]);
    const raced = await Promise.all([
      verifyCode(x.cookie, totp(secret, t0 - 30_000)),
      verifyCode(y.cookie, totp(secret, t0 - 30_000)),
    ]);
    expect(raced.map((r) => r.statusCode).toSorted((p, q) => p - q)).toEqual([200, 401]);
  });

  it('lets a one-time password expire after 7 days unused (V6.4.1)', async () => {
    const student = await newPerson(a, 'student', { mustChangePassword: true });
    const aged = (days: number) =>
      platformDb
        .updateTable('auth_accounts')
        .set({ created_at: new Date(Date.now() - days * 86_400_000) })
        .where('user_id', '=', student.id)
        .where('provider_id', '=', 'credential')
        .executeTakeFirstOrThrow();
    await aged(8);
    const late = await signIn(app, a, student);
    expect(late.response.statusCode).toBe(403);
    expect(late.response.json<{ code: string }>().code).toBe('PASSWORD_EXPIRED');
    expect((await me(a, late.cookie)).statusCode).toBe(401);
    // Within the 7 days it works, and a chosen password never expires.
    await aged(6);
    expect((await signIn(app, a, student)).response.statusCode).toBe(200);
    const chosen = await newPerson(a, 'student');
    await platformDb
      .updateTable('auth_accounts')
      .set({ created_at: new Date(Date.now() - 400 * 86_400_000) })
      .where('user_id', '=', chosen.id)
      .execute();
    expect((await signIn(app, a, chosen)).response.statusCode).toBe(200);
  });
});

describe('ending sessions (ASVS V7.5.2)', () => {
  it('ends one chosen session of the person’s own: not this one, and never another person’s', async () => {
    const student = await newPerson(a, 'student');
    const other = await newPerson(a, 'student');
    const phone = await signIn(app, a, student);
    const tablet = await signIn(app, a, student);
    const laptop = await signIn(app, a, student);
    const theirs = await signIn(app, a, other);
    const list = async (cookie: string) =>
      (await app.inject(a.host, { method: 'GET', url: '/api/me/sessions', cookie })).json<
        { id: string; current: boolean }[]
      >();
    const end = (id: string) =>
      app.inject(a.host, {
        method: 'POST',
        url: `/api/me/sessions/${id}/sign-out`,
        cookie: laptop.cookie,
      });
    const mine = await list(laptop.cookie);
    const current = mine.find((s) => s.current)?.id ?? '';
    const phoneId = (await list(phone.cookie)).find((s) => s.current)?.id ?? '';
    const theirId = (await list(theirs.cookie)).find((s) => s.current)?.id ?? '';

    expect((await end(phoneId)).json()).toEqual({ ok: true });
    expect((await me(a, phone.cookie)).statusCode).toBe(401);
    expect((await me(a, tablet.cookie)).statusCode).toBe(200);
    expect((await me(a, laptop.cookie)).statusCode).toBe(200);
    // This one ends by signing out; another person's is not found, and stays.
    expect((await end(current)).statusCode).toBe(400);
    expect((await end(theirId)).statusCode).toBe(404);
    expect((await me(a, theirs.cookie)).statusCode).toBe(200);
  });
});

describe('a session replaced by a passkey check (ASVS V7.2.4)', () => {
  it('ends the old session and keeps its push subscription, on the new one; never another person’s', async () => {
    const student = await newPerson(a, 'student');
    const other = await newPerson(a, 'student');
    const [old, fresh, theirs] = await Promise.all([
      signIn(app, a, student),
      signIn(app, a, student),
      signIn(app, a, other),
    ]);
    const row = (cookie: string) =>
      platformDb
        .selectFrom('auth_sessions')
        .select(['id', 'token', 'user_id'])
        .where('token', '=', signedSessionToken(cookie, app.secret) ?? 'none')
        .executeTakeFirstOrThrow();
    const [oldRow, freshRow, theirRow] = await Promise.all([
      row(old.cookie),
      row(fresh.cookie),
      row(theirs.cookie),
    ]);
    await runWithTenant(a.id, () =>
      db
        .insertInto('push_subscriptions')
        .values({
          user_id: student.id,
          session_id: oldRow.id,
          endpoint: 'https://fcm.googleapis.com/fcm/send/synthetic',
          p256dh: 'B'.repeat(87),
          auth: 'A'.repeat(22),
        })
        .execute(),
    );
    const to = { id: freshRow.id, userId: student.id };
    // Another person's session in the cookie: nothing of theirs ends.
    await runWithTenant(a.id, () => replaceSession(db, theirRow.token, to));
    expect((await me(a, theirs.cookie)).statusCode).toBe(200);

    await runWithTenant(a.id, () => replaceSession(db, oldRow.token, to));
    expect((await me(a, old.cookie)).statusCode).toBe(401);
    expect((await me(a, fresh.cookie)).statusCode).toBe(200);
    const kept = await runWithTenant(a.id, () =>
      db
        .selectFrom('push_subscriptions')
        .select('session_id')
        .where('user_id', '=', student.id)
        .execute(),
    );
    expect(kept).toEqual([{ session_id: freshRow.id }]);
  });
});
