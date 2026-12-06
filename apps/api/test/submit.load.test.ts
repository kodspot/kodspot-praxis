// A whole class submitting at once (PLAN.md Phase 13: the full-class load test; TEST_PLAN load
// targets). 100 students, each with their own session and a filled draft, write the method and
// submit over real HTTP to the API on its own port, through the database with row-level security,
// spread over 60 seconds as a class finishing a lab. Errors under 1%, and 95 in 100 requests must
// answer within 800 ms. Run with `pnpm load`; not part of the unit or integration runs.
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { runWithTenant } from '@praxis/db';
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
const SPREAD_MS = 60_000;
const P95_MS = 800;

let app: TestApp;
let a: College;
let port = 0;
const tag = () => randomBytes(3).toString('hex');

/** A request over real HTTP, as a phone sends it. */
function send(method: 'PATCH' | 'POST', path: string, cookie: string, body: object) {
  const payload = JSON.stringify(body);
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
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

const students: { cookie: string; recordId: string }[] = [];

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const principal = await newPerson(a, 'principal');
  const boss = await strongSession(app, a, principal);
  const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) =>
    app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
  const units = Object.fromEntries(
    (await call('GET', '/api/catalogue/units', boss))
      .json<{ id: string; code: string }[]>()
      .map((u) => [u.code, u.id]),
  );
  const ingredient = async (name: string, unit: string) =>
    (
      await call('POST', '/api/catalogue/ingredients', boss, {
        name: `${name} ${tag()}`,
        aliases: [],
        defaultUnitId: units[unit],
      })
    ).json<{ id: string }>().id;
  const [rice, ghee, salt] = await Promise.all([
    ingredient('Basmati rice', 'g'),
    ingredient('Ghee', 'ml'),
    ingredient('Salt', 'g'),
  ]);
  const dishId = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `D-${tag()}`,
      name: `Jeera rice ${tag()}`,
      basePax: 4,
      cookingTimeMin: 25,
      lines: [
        { ingredientId: rice, quantity: 250, unitId: units.g, miseEnPlace: 'washed' },
        { ingredientId: ghee, quantity: 30, unitId: units.ml },
        { ingredientId: salt, quantity: 5, unitId: units.g },
      ],
    })
  ).json<{ id: string }>().id;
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
  const sessionId = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [dishId],
    })
  ).json<{ id: string }>().id;
  // The class, ten at a time: every account's password is hashed and checked as in real use, and
  // each draft starts with the dish's lines, as the editor makes it.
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
        const created = await call('POST', '/api/records', cookie, { sessionId, dishId });
        if (created.statusCode !== 200) throw new Error(`record not made: ${created.body}`);
        return { cookie, recordId: created.json<{ id: string }>().id };
      }),
    );
    students.push(...made);
  }
  await app.server.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.server.address();
  port = typeof address === 'object' && address ? address.port : 0;
}, 300_000);
afterAll(async () => {
  await app.close();
  await closeDbs();
});

it(`takes ${STUDENTS} submissions in ${SPREAD_MS / 1000} seconds, errors under 1%, p95 under ${P95_MS} ms`, async () => {
  const started = Date.now();
  const results = (
    await Promise.all(
      students.map(async (s, i) => {
        // Spread evenly over the minute, as a class finishes and submits.
        await new Promise((done) => setTimeout(done, (i * SPREAD_MS) / STUDENTS));
        const timed = async (method: 'PATCH' | 'POST', path: string, body: object) => {
          const sent = performance.now();
          const answer = await send(method, path, s.cookie, body);
          return { ...answer, ms: performance.now() - sent };
        };
        const wrote = await timed('PATCH', `/api/records/${s.recordId}`, {
          method: 'Wash and soak the rice. Heat the ghee, add cumin, then the rice and water.',
        });
        const submitted = await timed('POST', `/api/records/${s.recordId}/submit`, {});
        return [wrote, submitted];
      }),
    )
  ).flat();
  const elapsed = Date.now() - started;
  const failed = results.filter((r) => r.status !== 200);
  const times = results.map((r) => r.ms).toSorted((x, y) => x - y);
  const p95 = times[Math.ceil(times.length * 0.95) - 1] ?? Infinity;
  console.log(
    `${results.length} requests in ${(elapsed / 1000).toFixed(1)} s, ${failed.length} failed: median ${times[Math.floor(times.length / 2)]?.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, max ${times.at(-1)?.toFixed(0)} ms`,
  );
  if (failed.length > 0) console.log(failed.map((r) => r.body).join('\n'));
  expect(failed.length / results.length).toBeLessThan(0.01);
  expect(p95).toBeLessThan(P95_MS);
  const submitted = await runWithTenant(a.id, () =>
    db
      .selectFrom('work_records')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where(
        'id',
        'in',
        students.map((s) => s.recordId),
      )
      .where('status', '=', 'submitted')
      .executeTakeFirstOrThrow(),
  );
  expect(Number(submitted.n)).toBeGreaterThanOrEqual(STUDENTS - 1);
}, 180_000);
