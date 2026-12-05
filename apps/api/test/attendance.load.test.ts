// A whole class scanning at once (PLAN.md Phase 8 exit criterion: 100 scans in 30 seconds). 100
// students, each with their own phone key and session, scan the rotating code over real HTTP to the
// API on its own port, through the database with row-level security, spread over 30 seconds. Every
// scan must be accepted, and 95 in 100 must answer within 800 ms (TEST_PLAN load targets).
// Run with `pnpm load:attendance`; not part of the unit or integration runs.
import { createHash, randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { runWithTenant } from '@praxis/db';
import { attendanceCode, fromBase64url, stepAt } from '@praxis/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { todayIn } from '../src/modules/sessions.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  signIn,
  startApp,
  strongSession,
  type College,
  type TestApp,
} from './helpers.ts';

const STUDENTS = 100;
const SPREAD_MS = 30_000;
const P95_MS = 800;

let app: TestApp;
let a: College;
let port = 0;
const tag = () => randomBytes(3).toString('hex');

/** A POST over real HTTP, as a phone sends it. */
function post(path: string, cookie: string, body: object) {
  const payload = JSON.stringify(body);
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          host: a.host,
          origin: `http://${a.host}`,
          cookie,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

const students: { cookie: string; thumbprint: string; sign: (text: string) => Promise<string> }[] =
  [];
let window = { id: '', secret: '' };

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, professor] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
  ]);
  const boss = await strongSession(app, a, principal);
  const teacher = await strongSession(app, a, professor);
  const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) =>
    app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: 'Hotel management',
      code: `L-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  const batchId = (
    await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: 'Load',
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: professor.id });
  // The class, ten at a time: every account's password is hashed and checked as in real use.
  for (let start = 0; start < STUDENTS; start += 10) {
    const made = await Promise.all(
      Array.from({ length: Math.min(10, STUDENTS - start) }, async () => {
        const person = await newPerson(a, 'student');
        await runWithTenant(a.id, () =>
          db
            .insertInto('batch_members')
            .values({ batch_id: batchId, user_id: person.id, member_kind: 'student' })
            .execute(),
        );
        const cookie = (await signIn(app, a, person)).cookie;
        const keys = await crypto.subtle.generateKey(
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['sign', 'verify'],
        );
        const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
        await call('POST', '/api/attendance/device', cookie, {
          publicKey: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y },
        });
        return {
          cookie,
          thumbprint: createHash('sha256')
            .update(JSON.stringify({ crv: 'P-256', kty: 'EC', x: jwk.x, y: jwk.y }))
            .digest('base64url'),
          sign: async (text: string) =>
            Buffer.from(
              await crypto.subtle.sign(
                { name: 'ECDSA', hash: 'SHA-256' },
                keys.privateKey,
                new TextEncoder().encode(text),
              ),
            ).toString('base64url'),
        };
      }),
    );
    students.push(...made);
  }
  const sessionId = (
    await call('POST', '/api/sessions', boss, {
      kind: 'outside_activity',
      batchId,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [],
    })
  ).json<{ id: string }>().id;
  window = (await call('POST', `/api/sessions/${sessionId}/attendance/window`, teacher)).json<{
    id: string;
    secret: string;
  }>();
  await app.server.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.server.address();
  port = typeof address === 'object' && address ? address.port : 0;
}, 300_000);
afterAll(async () => {
  await app.close();
  await closeDbs();
});

it(`takes ${STUDENTS} scans in ${SPREAD_MS / 1000} seconds, each accepted, p95 under ${P95_MS} ms`, async () => {
  const secret = fromBase64url(window.secret);
  const started = Date.now();
  const results = await Promise.all(
    students.map(async (s, i) => {
      // Spread evenly over the 30 seconds, as a class arrives at the screen.
      await new Promise((done) => setTimeout(done, (i * SPREAD_MS) / STUDENTS));
      const code = (await attendanceCode(secret, window.id, stepAt(Date.now()))).qr;
      const signedAt = Date.now();
      const sent = performance.now();
      const answer = await post('/api/attendance/scan', s.cookie, {
        code,
        thumbprint: s.thumbprint,
        signature: await s.sign(`${code}|${signedAt}`),
        signedAt,
      });
      return { status: answer.status, body: answer.body, ms: performance.now() - sent };
    }),
  );
  const elapsed = Date.now() - started;
  const failed = results.filter((r) => r.status !== 200);
  expect(failed.map((r) => r.body)).toEqual([]);
  const times = results.map((r) => r.ms).toSorted((x, y) => x - y);
  const p95 = times[Math.ceil(times.length * 0.95) - 1] ?? Infinity;
  console.log(
    `${results.length} scans in ${(elapsed / 1000).toFixed(1)} s: median ${times[Math.floor(times.length / 2)]?.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, max ${times.at(-1)?.toFixed(0)} ms`,
  );
  expect(p95).toBeLessThan(P95_MS);
  const marked = await runWithTenant(a.id, () =>
    db
      .selectFrom('attendance_entries')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('window_id', '=', window.id)
      .executeTakeFirstOrThrow(),
  );
  expect(Number(marked.n)).toBe(STUDENTS);
}, 120_000);
