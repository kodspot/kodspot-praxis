// The platform rules every route inherits: tenant from host, CSRF, headers, the route registry,
// the generated authorisation matrix, and the dev-only test API.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DEFAULT_ROLES } from '@praxis/shared';
import { loggedUrl } from '../src/app.ts';
import { HttpError } from '../src/routes.ts';
import { createCollege } from '../src/colleges.ts';
import {
  closeDbs,
  cookieFrom,
  db,
  newCollege,
  newPerson,
  platformDb,
  signIn,
  strongSession,
  startApp,
  TEST_API_SECRET,
  type College,
  type TestApp,
} from './helpers.ts';

const getOn = (host: string, url: string) => app.inject(host, { method: 'GET', url });
/** A field of a parsed log line. */
const field = (line: unknown, key: string): unknown => Reflect.get(Object(line), key);

let app: TestApp;
let a: College;
let b: College;

beforeAll(async () => {
  app = await startApp();
  // Before the app starts: a route that fails as a query past the time limit does.
  app.router.open({
    method: 'GET',
    url: '/api/test-slow',
    handler: async () => {
      // As PostgreSQL reports a query past the statement time limit.
      throw Object.assign(new Error('canceling statement due to statement timeout'), {
        code: '57014',
        severity: 'ERROR',
      });
    },
  });
  [a, b] = await Promise.all([newCollege(), newCollege()]);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('platform', () => {
  it('answers health checks on any host', async () => {
    expect((await app.inject('localhost', { method: 'GET', url: '/healthz' })).json()).toEqual({
      ok: true,
    });
    expect((await app.inject('localhost', { method: 'GET', url: '/readyz' })).json()).toEqual({
      ok: true,
    });
  });

  it('serves no college until the database role is checked, but answers health checks (audit A79)', async () => {
    let checked = false;
    const early = await startApp({ roleChecked: () => checked });
    try {
      const boot = () => early.inject(a.host, { method: 'GET', url: '/api/bootstrap' });
      expect((await boot()).statusCode).toBe(503);
      expect((await early.inject('localhost', { method: 'GET', url: '/healthz' })).statusCode).toBe(
        200,
      );
      checked = true;
      expect((await boot()).statusCode).toBe(200);
    } finally {
      await early.close();
    }
  });

  it('refuses hosts that belong to no college', async () => {
    const response = await app.inject('nowhere.test.localhost', {
      method: 'GET',
      url: '/api/bootstrap',
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toBe('unknown_host');
  });

  it("serves each host its own college's branding, signed out", async () => {
    const body = (await app.inject(a.host, { method: 'GET', url: '/api/bootstrap' })).json();
    expect(body.user).toBeNull();
    expect(body.tenant.shortName).toBe(a.host.split('.')[0]);
  });

  it('marks a demo college as a demo, in its bootstrap and its icon (Kishan, 14 Dec 2026)', async () => {
    const slug = `d-${randomUUID().slice(0, 8)}-demo`;
    const host = `${slug}.test.localhost`;
    await createCollege(platformDb, {
      name: 'Synthetic Demo',
      shortName: slug,
      slug,
      hosts: [host],
    });
    expect((await getOn(host, '/api/bootstrap')).json().demo).toBe(true);
    expect((await getOn(host, '/api/icon.svg')).body).toContain('>DEMO<');
    expect((await getOn(a.host, '/api/bootstrap')).json().demo).toBe(false);
    expect((await getOn(a.host, '/api/icon.svg')).body).not.toContain('DEMO');
  });

  it('refuses state-changing requests from another origin or with no origin', async () => {
    const payload = { email: 'x@example.com', password: 'whatever-long' };
    const foreign = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload,
      headers: { origin: 'https://evil.example' },
    });
    expect(foreign.statusCode).toBe(403);
    const none = await app.inject(a.host, {
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload,
      headers: { origin: '' },
    });
    expect(none.statusCode).toBe(403);
  });

  it('sends the security headers', async () => {
    const secure = await startApp({ env: { APP_ENV: 'dev', TEST_API_SECRET: undefined } });
    try {
      const headers = (await secure.inject(a.host, { method: 'GET', url: '/api/bootstrap' }))
        .headers;
      const csp = String(headers['content-security-policy']);
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain('https://challenges.cloudflare.com');
      expect(headers['strict-transport-security']).toContain('max-age=31536000');
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(String(headers['permissions-policy'])).toContain('camera=(self)');
      // API answers carry personal data: no browser or proxy keeps them (ASVS V14.2.2).
      expect(headers['cache-control']).toBe('no-store');
    } finally {
      await secure.close();
    }
  });

  it('refuses to start a route that declares no access', async () => {
    const broken = await startApp();
    try {
      // The types already refuse this; prove the run-time check too, as plain JavaScript would call it.
      const withoutPermission = { method: 'GET', url: '/x', handler: async () => ({}) };
      expect(() =>
        Reflect.apply(broken.router.guarded, broken.router, [withoutPermission]),
      ).toThrow('guarded routes need a permission');
      // Around the router, straight on Fastify: the start-up hook refuses it.
      let refused: unknown;
      try {
        broken.server.route({ method: 'GET', url: '/no-access', handler: async () => ({}) });
        await broken.server.ready();
      } catch (error) {
        refused = error;
      }
      expect(String(refused)).toContain('declares no permission and is not public');
    } finally {
      await broken.close();
    }
  });

  it('records the colleges it creates in the audit log, as the platform', async () => {
    const entries = await runWithTenant(a.id, () =>
      db.selectFrom('audit_log').select(['action', 'actor_kind', 'actor_id']).execute(),
    );
    expect(entries).toContainEqual({
      action: 'college.created',
      actor_kind: 'platform',
      actor_id: null,
    });
  });

  it('logs the client, the college and the person, and each sign-in step by its answer (ASVS V16.2.1, V16.3.1, V15.3.4)', async () => {
    const lines: unknown[] = [];
    const logged = await startApp({
      env: { APP_ENV: 'dev', TEST_API_SECRET: undefined, LOG_LEVEL: 'info' },
      logStream: { write: (line) => void lines.push(JSON.parse(line)) },
    });
    try {
      const person = await newPerson(a, 'student');
      const from = { 'cf-connecting-ip': '203.0.113.7' };
      await logged.inject(a.host, {
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: from,
        payload: { email: person.email, password: 'not-the-password-at-all' },
      });
      const good = await logged.inject(a.host, {
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: from,
        payload: { email: person.email, password: person.password },
      });
      const cookie = cookieFrom(good);
      await logged.inject(a.host, { method: 'GET', url: '/api/me', cookie, headers: from });

      // Each sign-in step, refused then passed, the person known once they are in.
      const steps = lines.filter((l) => field(l, 'event') === 'sign_in');
      expect(steps.map((l) => [field(l, 'status'), field(l, 'userId')])).toEqual([
        [401, undefined],
        [200, person.id],
      ]);
      // The lines so far all came with Cloudflare's header.
      const withHeader = lines.length;
      // A refused code is a line too, with the library's reason (it names no account: the
      // library's own lock counts wrong codes per person).
      const professor = await newPerson(a, 'professor');
      await strongSession(logged, a, professor);
      const pending = await signIn(logged, a, professor);
      await logged.inject(a.host, {
        method: 'POST',
        url: '/api/auth/two-factor/verify-totp',
        cookie: pending.cookie,
        payload: { code: '000000' },
      });
      const code = lines.findLast((l) => field(l, 'event') === 'sign_in');
      expect([field(code, 'endpoint'), field(code, 'status'), field(code, 'reason')]).toEqual([
        'POST /api/auth/two-factor/verify-totp',
        401,
        'INVALID_CODE',
      ]);
      // The same email counts together, and is never written out.
      expect(new Set(steps.map((l) => field(l, 'emailKey'))).size).toBe(1);
      expect(JSON.stringify(lines)).not.toContain(person.email);
      expect(JSON.stringify(lines)).not.toContain(cookie.split('=')[1]?.split(';')[0] ?? 'none');
      // A request's lines name its college and person, and the client behind the tunnel.
      const done = lines.find(
        (l) => field(l, 'msg') === 'request completed' && field(l, 'userId') === person.id,
      );
      expect(field(done, 'tenantId')).toBe(a.id);
      const incoming = lines
        .slice(0, withHeader)
        .filter((l) => field(l, 'msg') === 'incoming request');
      expect(incoming.length).toBeGreaterThan(2);
      for (const line of incoming)
        expect(field(field(line, 'req'), 'remoteAddress')).toBe('203.0.113.7');
    } finally {
      await logged.close();
    }
  });

  it('writes nothing but JSON lines to the console, the auth library included (review, 6 Dec 2026)', async () => {
    const written: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
        written.push(parts.map(String).join(' '));
      }),
    );
    try {
      const person = await newPerson(a, 'student');
      // The library logs a refused password itself.
      const refused = await signIn(app, a, { email: person.email, password: 'not-the-password-x' });
      expect(refused.response.statusCode).toBe(401);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(written.length).toBeGreaterThan(0);
    for (const line of written) {
      expect(() => JSON.parse(line) as unknown).not.toThrow();
      expect(line).not.toContain('@');
    }
  });

  it('answers a cancelled query as busy, to be tried again, not as a fault (review, 6 Dec 2026)', async () => {
    const slow = await app.inject(a.host, { method: 'GET', url: '/api/test-slow' });
    expect(slow.statusCode).toBe(503);
    expect(slow.json<{ error: string }>().error).toBe('busy');
    expect(slow.headers['retry-after']).toBe('5');
  });

  it('logs URLs without query strings or reset tokens', () => {
    expect(loggedUrl('/api/auth/reset-password/abc123?callbackURL=%2F')).toBe(
      '/api/auth/reset-password/[token]',
    );
    expect(loggedUrl('/reset?token=abc123')).toBe('/reset');
    expect(loggedUrl('/api/me')).toBe('/api/me');
  });
});

describe('web app', () => {
  it('answers a reply that breaks its own schema as a server fault, and a busy server as retry (review, 14 Dec 2026)', async () => {
    const web = await startApp({});
    // A server bug, not the phone's: 500, which the phone's sync retries, never a final 400.
    web.router.open({
      method: 'GET',
      url: '/api/test-broken-reply',
      // A schema no reply can meet, as a reply that does not match it would.
      response: z.object({ ok: z.literal(true) }).refine(() => false),
      handler: async () => ({ ok: true as const }),
    });
    web.router.open({
      method: 'GET',
      url: '/api/test-busy',
      handler: async () => {
        throw new HttpError(503, 'busy', 'The server is busy. Try again in a moment.');
      },
    });
    try {
      const broken = await web.inject(a.host, { method: 'GET', url: '/api/test-broken-reply' });
      expect(broken.statusCode).toBe(500);
      expect(broken.json().error).toBe('server_error');
      const busy = await web.inject(a.host, { method: 'GET', url: '/api/test-busy' });
      expect(busy.statusCode).toBe(503);
      expect(busy.headers['retry-after']).toBe('5');
      expect(busy.json().error).toBe('busy');
    } finally {
      await web.close();
    }
  });

  it("answers errors in the app's own shape when it serves the build too (acceptance, 14 Dec 2026)", async () => {
    // On dev and prod the build is served: an error's code must still be in `error`, where the
    // app reads it (the passkey check before signing off a review never opened without it).
    const dist = join(mkdtempSync(join(tmpdir(), 'praxis-web-')), 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<html><head><title>Praxis</title></head></html>');
    const web = await startApp({ webDist: dist });
    try {
      const refused = await web.inject(a.host, {
        method: 'POST',
        url: '/api/lab-screen/pair',
        payload: { code: 'ZZZZ-ZZZZ' },
      });
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({
        error: 'invalid_code',
        message: 'That code is not right, or it has expired.',
      });
    } finally {
      await web.close();
    }
  });

  it("serves the built app with the college's name, caches hashed files, and keeps paths inside the build", async () => {
    const root = mkdtempSync(join(tmpdir(), 'praxis-web-'));
    const dist = join(root, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    // Next to the build folder, so an escaping path would reach it.
    writeFileSync(join(root, 'secret.txt'), 'SENTINEL-OUTSIDE-THE-BUILD');
    writeFileSync(
      join(dist, 'index.html'),
      '<html><head><meta name="theme-color" content="#f6f1e7" /><title>Praxis</title></head></html>',
    );
    writeFileSync(join(dist, 'assets', 'app-1234.js'), 'console.log(1)');
    writeFileSync(join(dist, 'sw.js'), '// worker');
    const web = await startApp({ webDist: dist });
    try {
      const page = await web.inject(a.host, { method: 'GET', url: '/some/screen' });
      expect(page.headers['content-type']).toContain('text/html');
      expect(page.body).toContain(`<title>${a.host.split('.')[0]}</title>`);
      // no-transform: Cloudflare then leaves the page as written (no analytics script injected).
      expect(page.headers['cache-control']).toBe('no-cache, no-transform');
      const asset = await web.inject(a.host, { method: 'GET', url: '/assets/app-1234.js' });
      expect(asset.headers['cache-control']).toContain('immutable');
      expect(
        (await web.inject(a.host, { method: 'GET', url: '/sw.js' })).headers['cache-control'],
      ).toBe('no-cache');
      for (const url of [
        '/..%2Fsecret.txt',
        '/../secret.txt',
        '/%2e%2e/secret.txt',
        '/assets/..%2F..%2Fsecret.txt',
      ]) {
        const escape = await web.inject(a.host, { method: 'GET', url });
        expect({ url, leaked: escape.body.includes('SENTINEL') }).toEqual({ url, leaked: false });
      }
      const api = await web.inject(a.host, { method: 'GET', url: '/api/nothing-here' });
      expect(api.statusCode).toBe(404);
      expect(api.json().error).toBe('not_found');
    } finally {
      await web.close();
    }
  });

  it("escapes a college's own app name in its page (ASVS V1.1.2)", async () => {
    const c = await newCollege();
    // The principal types the app name; 40 characters at most.
    const named = '</title><script>alert(1)</script>&"';
    await platformDb
      .updateTable('tenant_branding')
      .set({ app_name: named })
      .where('tenant_id', '=', c.id)
      .executeTakeFirstOrThrow();
    const dist = join(mkdtempSync(join(tmpdir(), 'praxis-web-')), 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<html><head><title>Praxis</title></head></html>');
    const web = await startApp({ webDist: dist });
    try {
      const page = await web.inject(c.host, { method: 'GET', url: '/' });
      expect(page.body).toContain(
        '<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;&quot;</title>',
      );
      expect(page.body).not.toContain('<script>');
    } finally {
      await web.close();
    }
  });

  it('puts a "$" in the app name into the page as typed, not as a replacement pattern', async () => {
    const c = await newCollege();
    await platformDb
      .updateTable('tenant_branding')
      .set({ app_name: "Chef$'s $& Kitchen", accent_color: '#123456' })
      .where('tenant_id', '=', c.id)
      .executeTakeFirstOrThrow();
    const dist = join(mkdtempSync(join(tmpdir(), 'praxis-web-')), 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(
      join(dist, 'index.html'),
      '<html><head><meta name="theme-color" content="#f6f1e7" /><title>Praxis</title></head></html>',
    );
    const web = await startApp({ webDist: dist });
    try {
      const page = await web.inject(c.host, { method: 'GET', url: '/' });
      expect(page.body).toContain('<title>Chef$&#39;s $&amp; Kitchen</title>');
      expect(page.body).toContain('content="#123456"');
    } finally {
      await web.close();
    }
  });

  it('sends build files compressed, as the browser takes them (Phase 13 performance)', async () => {
    const dist = join(mkdtempSync(join(tmpdir(), 'praxis-web-')), 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<html><head><title>Praxis</title></head></html>');
    // As the build leaves them: each file, and beside it its brotli and gzip copies.
    const script = 'console.log("a build file");\n'.repeat(200);
    writeFileSync(join(dist, 'assets', 'app-1234.js'), script);
    writeFileSync(join(dist, 'assets', 'app-1234.js.br'), brotliCompressSync(script));
    writeFileSync(join(dist, 'assets', 'app-1234.js.gz'), gzipSync(script));
    const web = await startApp({ webDist: dist });
    try {
      const get = (encodings: string) =>
        web.inject(a.host, {
          method: 'GET',
          url: '/assets/app-1234.js',
          headers: { 'accept-encoding': encodings },
        });
      const br = await get('gzip, deflate, br');
      expect(br.headers['content-encoding']).toBe('br');
      expect(brotliDecompressSync(br.rawPayload).toString()).toBe(script);
      expect(br.headers['content-type']).toContain('javascript');
      expect(br.headers['cache-control']).toContain('immutable');
      expect(String(br.headers.vary).toLowerCase()).toContain('accept-encoding');
      const gz = await get('gzip');
      expect(gz.headers['content-encoding']).toBe('gzip');
      expect(gunzipSync(gz.rawPayload).toString()).toBe(script);
      const plain = await get('identity');
      expect(plain.headers['content-encoding']).toBeUndefined();
      expect(plain.body).toBe(script);
    } finally {
      await web.close();
    }
  });

  it('lets a class on one IP open and install the app at once, and still limits the API (found 5 Dec 2026, review)', async () => {
    const dist = join(mkdtempSync(join(tmpdir(), 'praxis-web-')), 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<html><head><title>Praxis</title></head></html>');
    writeFileSync(join(dist, 'assets', 'app-1234.js'), 'console.log(1)');
    writeFileSync(join(dist, 'sw.js'), '// worker');
    writeFileSync(join(dist, 'theme.js'), '// theme');
    writeFileSync(join(dist, 'precache.json'), '{"assets":["/assets/app-1234.js"]}');
    const web = await startApp({ webDist: dist });
    try {
      await web.server.ready();
      // One address, as a class behind the college's one public IP, signed out on its first day.
      const get = (url: string) =>
        web.server.inject({
          method: 'GET',
          url,
          remoteAddress: '10.250.0.2',
          headers: { host: a.host },
        });
      // What one phone asks for as it opens the app and its service worker installs.
      const phone = [
        '/',
        '/theme.js',
        '/sw.js',
        '/manifest.webmanifest',
        '/api/bootstrap',
        '/precache.json',
        '/',
        '/assets/app-1234.js',
        '/api/bootstrap',
      ];
      const sixty = await Promise.all(
        Array.from({ length: 60 }, () => phone.map((url) => get(url))).flat(),
      );
      expect(sixty.filter((r) => r.statusCode !== 200).map((r) => r.statusCode)).toEqual([]);
      // The API keeps a limit for an address that is not signed in: 1,200 a minute (the app's
      // start, /api/bootstrap, has its own since audit A28).
      const many = await Promise.all(Array.from({ length: 1150 }, () => get('/api/me')));
      expect(many.some((r) => r.statusCode === 429)).toBe(true);
    } finally {
      await web.close();
    }
  });
});

describe('authorisation matrix', () => {
  it("refuses every guarded route when signed out and with another college's session", async () => {
    const outsider = await newPerson(b, 'principal');
    const { cookie: otherCollege } = await signIn(app, b, outsider);
    const guarded = app.router.registered.filter((r) => 'permission' in r.access);
    expect(guarded.length).toBeGreaterThan(0);
    for (const route of guarded) {
      for (const method of [route.method].flat()) {
        for (const cookie of ['', otherCollege]) {
          const response = await app.inject(a.host, { method, url: route.url, cookie });
          expect(response.statusCode, `${method} ${route.url}`).toBe(401);
        }
      }
    }
  });

  // Each role of the same college, staff past their second factor: a route whose permission the
  // role does not hold answers 403 before its handler runs (audit A83). Record-level rules and
  // checks inside handlers are each module's own tests.
  it('refuses every guarded route to a role of the same college that lacks its permission', async () => {
    const guarded = app.router.registered.flatMap((r) =>
      'permission' in r.access ? [{ ...r, permission: r.access.permission }] : [],
    );
    for (const role of ['principal', 'professor', 'student', 'stores_manager', 'chef'] as const) {
      const person = await newPerson(a, role);
      const cookie =
        role === 'student'
          ? (await signIn(app, a, person)).cookie
          : await strongSession(app, a, person);
      const held = new Set<string>(DEFAULT_ROLES[role].permissions);
      const refused: string[] = [];
      for (const route of guarded) {
        if (held.has(route.permission)) continue;
        for (const method of [route.method].flat()) {
          const response = await app.inject(a.host, { method, url: route.url, cookie });
          if (
            response.statusCode !== 403 ||
            response.json<{ error: string }>().error !== 'forbidden'
          )
            refused.push(`${role} ${method} ${route.url}: ${response.statusCode}`);
        }
      }
      expect(refused).toEqual([]);
    }
  }, 180_000);

  it('asks a Stores Manager and a chef for a second factor before anything else', async () => {
    for (const role of ['stores_manager', 'chef'] as const) {
      const { cookie } = await signIn(app, a, await newPerson(a, role));
      const response = await app.inject(a.host, {
        method: 'GET',
        url: '/api/catalogue/units',
        cookie,
      });
      expect({ role, status: response.statusCode, ...response.json<object>() }).toMatchObject({
        role,
        status: 403,
        error: 'mfa_enrolment_required',
      });
    }
  });
});

const make = (target: TestApp, secret?: string) =>
  target.inject(a.host, {
    method: 'POST',
    url: '/api/test/people',
    payload: { role: 'student' },
    headers: secret ? { 'x-test-api-secret': secret } : {},
  });

describe('test API', () => {
  it('creates a synthetic person only with the secret', async () => {
    expect((await make(app)).statusCode).toBe(404);
    expect((await make(app, 'wrong-secret')).statusCode).toBe(404);
    const made = await make(app, TEST_API_SECRET);
    expect(made.statusCode).toBe(200);
    const person = made.json<{ email: string; password: string }>();
    expect(person.email).toMatch(/@example\.com$/);
    expect((await signIn(app, a, person)).response.statusCode).toBe(200);
  });

  it('does not exist in prod', async () => {
    const prod = await startApp({ env: { APP_ENV: 'prod' } });
    try {
      expect((await make(prod, TEST_API_SECRET)).statusCode).toBe(404);
    } finally {
      await prod.close();
    }
  });
});
