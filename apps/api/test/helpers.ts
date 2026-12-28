import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDiskStorage, type Storage } from '@praxis/storage';
// Builds the real app on the test database and talks to it through Fastify's inject (no network).
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createAuthFactory, createPerson, type AuthNotice, type AuthOptions } from '@praxis/auth';
import {
  createDb,
  createQueue,
  ensureQueues,
  resetTokenKey,
  runWithTenant,
  type Db,
  type Queue,
} from '@praxis/db';
import type { RoleKey } from '@praxis/shared';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { buildApp, type AppOptions } from '../src/app.ts';
import { authNotices } from '../src/auth-notices.ts';
import { assignRole, createCollege } from '../src/colleges.ts';

function testUrl(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run the tests through \`pnpm test:int\`.`);
  return value;
}

export const db: Db = createDb(testUrl('TEST_DATABASE_URL_APP'), { max: 6 });
export const platformDb: Db = createDb(testUrl('TEST_DATABASE_URL_PLATFORM'), { max: 2 });
export const TEST_API_SECRET = randomBytes(24).toString('hex');

export interface TestApp {
  inject: (
    host: string,
    options: InjectOptions & { cookie?: string },
  ) => Promise<LightMyRequestResponse>;
  router: Awaited<ReturnType<typeof buildApp>>['router'];
  /** The Fastify instance itself, for tests that go around the router. */
  server: Awaited<ReturnType<typeof buildApp>>['app'];
  close: () => Promise<void>;
  waits: number[];
  /** What the auth library asked to email, in order. */
  notices: AuthNotice[];
  /** Resolves once every notice so far is queued (they are queued in the background). */
  noticesQueued: () => Promise<void>;
  /** The auth secret this app signs cookies with. */
  secret: string;
  /** The job sender: tests find the jobs a request queued. */
  queue: Queue;
  /** Where this app keeps files, for tests that run the worker's jobs on them. */
  storage: Storage;
}

let lastIp = 0;
/** Each request from its own address, so the per-IP limits stay out of the way of the rules under test. */
function nextIp(): string {
  lastIp += 1;
  return `10.${(lastIp >> 16) & 255}.${(lastIp >> 8) & 255}.${lastIp & 255}`;
}

export async function startApp(
  options: {
    env?: Partial<AppOptions['env']>;
    auth?: Partial<AuthOptions>;
    webDist?: string;
    writing?: AppOptions['writing'];
    /** The app's own log settings, with the lines handed here instead of being dropped. */
    logStream?: AppOptions['logStream'];
    snsFetch?: AppOptions['snsFetch'];
    roleChecked?: AppOptions['roleChecked'];
  } = {},
): Promise<TestApp> {
  const waits: number[] = [];
  const notices: AuthNotice[] = [];
  const queuing: Promise<void>[] = [];
  const secret = randomBytes(32).toString('hex');
  const env = {
    APP_ENV: 'local' as const,
    LOG_LEVEL: 'warn' as const,
    TEST_API_SECRET,
    AUTH_SECRET: secret,
    ...options.env,
  };
  const queue = createQueue(db, 'sender');
  await queue.start();
  await ensureQueues(queue);
  const queueNotice = authNotices(db, queue, resetTokenKey(env));
  const authFor = createAuthFactory({
    db,
    secret,
    breachCheck: false,
    clientIpHeader: 'x-praxis-client-ip',
    notify: (notice) => {
      notices.push(notice);
      queuing.push(queueNotice(notice));
    },
    sleep: async (ms) => void waits.push(ms),
    ...options.auth,
  });
  const storage = createDiskStorage(await mkdtemp(join(tmpdir(), 'praxis-files-')));
  const { app, router } = await buildApp({
    env,
    db,
    authFor,
    queue,
    storage,
    typst: join('.local', 'typst', process.platform === 'win32' ? 'typst.exe' : 'typst'),
    ...(options.writing ? { writing: options.writing } : {}),
    ...(options.snsFetch ? { snsFetch: options.snsFetch } : {}),
    ...(options.roleChecked ? { roleChecked: options.roleChecked } : {}),
    breachCheck: false,
    ...(options.logStream ? { logStream: options.logStream } : { logger: false }),
    ...(options.webDist ? { webDist: options.webDist } : {}),
  });
  const scheme = env.APP_ENV === 'local' ? 'http' : 'https';
  return {
    router,
    server: app,
    waits,
    notices,
    noticesQueued: async () => void (await Promise.all(queuing)),
    secret,
    queue,
    storage,
    close: async () => {
      await app.close();
      await queue.stop({ graceful: false });
    },
    inject: async (host, { cookie, headers, ...rest }) => {
      await app.ready();
      return app.inject({
        remoteAddress: nextIp(),
        ...rest,
        headers: {
          host,
          origin: `${scheme}://${host}`,
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
      });
    },
  };
}

export async function closeDbs(): Promise<void> {
  await Promise.all([db.destroy(), platformDb.destroy()]);
}

export interface College {
  id: string;
  host: string;
}

/**
 * The time zone of a test college whose tests place things around "now": India's, or the one in
 * PRAXIS_TEST_ZONE. Tests that only passed by day stopped a release on the night of 16 Dec 2026;
 * a zone where it is near midnight now shows such a test at any hour (docs/qa/phase-20.md).
 */
export function testZone(): string {
  return process.env.PRAXIS_TEST_ZONE ?? 'Asia/Kolkata';
}

export async function newCollege(zone = 'Asia/Kolkata'): Promise<College> {
  const slug = `c-${randomUUID().slice(0, 8)}`;
  const host = `${slug}.test.localhost`;
  const id = await createCollege(platformDb, {
    name: `Synthetic ${slug}`,
    shortName: slug,
    slug,
    hosts: [host],
  });
  // Tests plan practicals at set times of any day, so picking stays open in a test college and
  // attendance opens only by hand; the tests of picking (Phase 15e) and of attendance opening by
  // itself (Phase 15g) set the college default back.
  await runWithTenant(id, () =>
    platformDb
      .insertInto('tenant_settings')
      .values([
        { key: 'practical.picking_minutes', value: JSON.stringify(0), updated_by: null },
        { key: 'attendance.auto_minutes', value: JSON.stringify(0), updated_by: null },
      ])
      .execute(),
  );
  if (zone !== 'Asia/Kolkata')
    await platformDb.updateTable('tenants').set({ timezone: zone }).where('id', '=', id).execute();
  return { id, host };
}

export interface Person {
  id: string;
  email: string;
  password: string;
}

export function newPerson(
  college: College,
  role: RoleKey,
  overrides: { email?: string; mustChangePassword?: boolean } = {},
): Promise<Person> {
  const email = overrides.email ?? `${randomUUID()}@example.com`;
  const password = `pw-${randomBytes(12).toString('hex')}`;
  return runWithTenant(college.id, async () => {
    const { id } = await createPerson(db, {
      email,
      name: 'Synthetic Person',
      password,
      mustChangePassword: overrides.mustChangePassword ?? false,
    });
    await assignRole(db, id, role);
    return { id, email, password };
  });
}

/** The cookie header for the session cookies a response set. */
export function cookieFrom(response: LightMyRequestResponse): string {
  return response.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

export async function signIn(
  app: TestApp,
  college: College,
  person: Pick<Person, 'email' | 'password'>,
) {
  const response = await app.inject(college.host, {
    method: 'POST',
    url: '/api/auth/sign-in/email',
    payload: { email: person.email, password: person.password },
  });
  return { response, cookie: cookieFrom(response) };
}

/**
 * A staff member's session that has passed MFA: signs in, sets up an authenticator app and
 * types its code. Good for 10 minutes of sensitive actions.
 */
export async function strongSession(
  app: TestApp,
  college: College,
  person: Person,
): Promise<string> {
  const first = await signIn(app, college, person);
  const enabled = await app.inject(college.host, {
    method: 'POST',
    url: '/api/auth/two-factor/enable',
    cookie: first.cookie,
    payload: { password: person.password },
  });
  const secret = new URL(enabled.json<{ totpURI: string }>().totpURI).searchParams.get('secret');
  const verified = await app.inject(college.host, {
    method: 'POST',
    url: '/api/auth/two-factor/verify-totp',
    cookie: first.cookie,
    payload: { code: totp(secret ?? '') },
  });
  if (verified.statusCode !== 200) throw new Error(`MFA set-up failed: ${verified.body}`);
  return cookieFrom(verified);
}

/** RFC 6238 TOTP, as an authenticator app computes it. */
export function totp(base32Secret: string, now = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of base32Secret.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? []);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, '0');
}
