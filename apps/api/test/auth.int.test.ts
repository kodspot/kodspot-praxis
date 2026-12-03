// Every rule in SECURITY.md sections 2 and 3 that the API can prove without a browser.
import { createServer, type Server } from 'node:http';
import { runWithTenant } from '@praxis/db';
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
  totp,
  type College,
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

describe('signing in', () => {
  it('signs in with the right password and knows who is asking', async () => {
    const student = await newPerson(a, 'student');
    const { response, cookie } = await signIn(app, a, student);
    expect(response.statusCode).toBe(200);
    const body = (await me(a, cookie)).json();
    expect(body).toMatchObject({
      email: student.email,
      roles: ['student'],
      permissions: ['profile.read'],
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
      payload: { code: totp(secret) },
    });
    expect(second.statusCode).toBe(200);
    const strong = cookieFrom(second);
    expect((await probe(a, strong)).json()).toEqual({ ok: true });
    const marked = await platformDb
      .selectFrom('auth_sessions')
      .select('last_strong_auth_at')
      .where('user_id', '=', professor.id)
      .where('last_strong_auth_at', 'is not', null)
      .execute();
    expect(marked.length).toBeGreaterThan(0);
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
  it('once an account has a passkey, a password-only session cannot add, remove or swap factors', async () => {
    const professor = await newPerson(a, 'professor');
    // A passkey from an earlier enrolment. Its key is never used here.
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
    expect((await me(a, cookie)).json().mfaStepUpRequired).toBe(true);
    const attempts = [
      app.inject(a.host, {
        method: 'GET',
        url: '/api/auth/passkey/generate-register-options',
        cookie,
      }),
      app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/passkey/delete-passkey',
        cookie,
        payload: { id: passkeyId },
      }),
      app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/two-factor/enable',
        cookie,
        payload: { password: professor.password },
      }),
    ];
    for (const response of await Promise.all(attempts)) {
      expect(response.statusCode).toBe(403);
      expect(response.json().code).toBe('STRONG_AUTH_REQUIRED');
    }
    const left = await platformDb
      .selectFrom('auth_passkeys')
      .select('id')
      .where('id', '=', passkeyId)
      .execute();
    expect(left).toHaveLength(1);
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

describe('Turnstile', () => {
  let stub: Server;
  let verifyUrl = '';
  beforeAll(async () => {
    // Stands in for Cloudflare: the token "pass" passes, anything else fails.
    stub = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const token =
          new URLSearchParams(body).get('response') ?? JSON.parse(body || '{}').response;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ success: token === 'pass', hostname: a.host }));
      });
    });
    await new Promise<void>((done) => stub.listen(0, '127.0.0.1', done));
    const address = stub.address();
    if (!address || typeof address === 'string') throw new Error('stub has no port');
    verifyUrl = `http://127.0.0.1:${address.port}/verify`;
  });
  afterAll(() => new Promise<void>((done) => stub.close(() => done())));

  it('checks the widget token on sign-in', async () => {
    const guarded = await startApp({
      auth: { turnstile: { secretKey: 'test-secret', verifyUrl } },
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
    } finally {
      await guarded.close();
    }
  });
});
