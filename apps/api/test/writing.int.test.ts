// "Improve my method" (J5.2, ADR-0007) with the provider replaced by a recorder: only the method
// text is sent, without personal data; the daily limit, the monthly budget, the cache, the off
// switch and a failing provider all give a clear answer.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../src/modules/sessions.ts';
import { Unavailable, type WritingProvider } from '../src/writing.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  signIn,
  startApp,
  strongSession,
  type College,
  type Person,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let boss: string;
let pupil: string;
let classmate: string;
let student: Person;
let peerId = '';
let principalId = '';
let recordId = '';
const sent: string[] = [];
let failNext = false;

const recorder: WritingProvider = {
  model: 'test-model',
  improve: async (text) => {
    sent.push(text);
    // A real call takes a while: requests sent together overlap here as they would in use.
    await new Promise((done) => setTimeout(done, 40));
    if (failNext) {
      failNext = false;
      throw new Unavailable('down');
    }
    return { text: `Improved: ${text}`, inputTokens: 700, outputTokens: 500 };
  },
};

const tag = () => randomBytes(3).toString('hex');
type Method = 'GET' | 'POST' | 'PATCH';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const improve = (text: string, cookie = pupil, id = recordId) =>
  call('POST', `/api/records/${id}/improve`, cookie, { text });
const setSetting = (key: string, value: unknown) =>
  runWithTenant(a.id, () =>
    db
      .insertInto('tenant_settings')
      .values({ key, value: JSON.stringify(value) })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'key']).doUpdateSet({ value: JSON.stringify(value) }),
      )
      .execute(),
  );
const reason = async (text: string) =>
  (await improve(text)).json<{ issues?: { message: string }[] }>().issues?.[0]?.message;
const usedToday = async () =>
  Number(
    (
      await runWithTenant(a.id, () =>
        db
          .selectFrom('ai_usage')
          .select((eb) => eb.fn.countAll<string>().as('n'))
          .where('user_id', '=', student.id)
          .where('is_cache_hit', '=', false)
          .executeTakeFirstOrThrow(),
      )
    ).n,
  );
const clearSetting = (key: string) =>
  runWithTenant(a.id, () => db.deleteFrom('tenant_settings').where('key', '=', key).execute());

beforeAll(async () => {
  app = await startApp({ writing: recorder });
  a = await newCollege();
  const [principal, mine, peer] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
  ]);
  student = mine;
  peerId = peer.id;
  principalId = principal.id;
  boss = await strongSession(app, a, principal);
  [pupil, classmate] = await Promise.all([
    signIn(app, a, mine).then((s) => s.cookie),
    signIn(app, a, peer).then((s) => s.cookie),
  ]);
  const dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `D-${tag()}`,
      name: 'Upma',
      basePax: 4,
      lines: [],
    })
  ).json<{ id: string }>().id;
  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: 'HM',
      code: `P-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  const batchId = (
    await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: 'A',
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    })
  ).json<{ id: string }>().id;
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values([
        { batch_id: batchId, user_id: mine.id, member_kind: 'student' },
        { batch_id: batchId, user_id: peer.id, member_kind: 'student' },
      ])
      .execute(),
  );
  const sessionId = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  recordId = (await call('POST', '/api/records', pupil, { sessionId, dishId: dish })).json<{
    id: string;
  }>().id;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J5.2: improve my method', () => {
  it('sends only the method, without emails or phone numbers, and never a name, URN or college', async () => {
    // The student writes their own name, URN and college into the method: none of it is sent.
    const urn = `URN-${tag()}`;
    await runWithTenant(a.id, () =>
      db.updateTable('users').set({ urn }).where('id', '=', student.id).execute(),
    );
    const college = await runWithTenant(a.id, () =>
      db.selectFrom('tenants').select(['name', 'short_name']).executeTakeFirstOrThrow(),
    );
    const text = `roast semolina 2 min, add 300 ml water ${tag()}. Cooked by synthetic person (${urn}) of ${college.name}, ${college.short_name}, ${a.host}. ask me on asha@example.com or 9845012345`;
    const answer = await improve(text);
    expect(answer.statusCode).toBe(200);
    expect(answer.json<{ improved: string }>().improved).toMatch(/^Improved: /);
    const out = sent.at(-1) ?? '';
    expect(out).toContain('roast semolina 2 min, add 300 ml water');
    for (const personal of [
      'asha@example.com',
      '9845012345',
      student.email,
      'Synthetic',
      'synthetic person',
      urn,
      college.name,
      college.short_name,
      a.host,
    ])
      expect(out).not.toContain(personal);
  });

  it('never sends a name, even one that is a cooking word, and gives the student their words back', async () => {
    const before = await runWithTenant(a.id, () =>
      db.selectFrom('users').select('name').where('id', '=', student.id).executeTakeFirstOrThrow(),
    );
    const surname = `Kulkarni${tag()}`;
    await runWithTenant(a.id, () =>
      db
        .updateTable('users')
        .set({ name: `Basil ${surname}` })
        .where('id', '=', student.id)
        .execute(),
    );
    await setSetting('ai.daily_limit', (await usedToday()) + 1);
    try {
      const text = `Tear the basil leaves ${tag()}. Cooked by Basil ${surname}. ${surname} adds basil last.`;
      const answer = await improve(text);
      expect(answer.statusCode).toBe(200);
      const out = sent.at(-1) ?? '';
      expect(out).not.toMatch(/basil/i);
      expect(out).not.toContain(surname);
      expect(out).toMatch(/^Tear the \[\[P\d+\]\] leaves/);
      // The rewrite comes back with every word as the student wrote it.
      expect(answer.json<{ improved: string }>().improved).toBe(`Improved: ${text}`);
    } finally {
      await clearSetting('ai.daily_limit');
      await runWithTenant(a.id, () =>
        db.updateTable('users').set({ name: before.name }).where('id', '=', student.id).execute(),
      );
    }
  });

  it('lets only as many taps through as the limit allows, even at the same moment', async () => {
    await setSetting('ai.daily_limit', (await usedToday()) + 2);
    try {
      const before = sent.length;
      const answers = await Promise.all(
        Array.from({ length: 5 }, (_, i) => improve(`at once ${i} ${tag()}`)),
      );
      expect(answers.filter((r) => r.statusCode === 200)).toHaveLength(2);
      expect(answers.filter((r) => r.statusCode === 503)).toHaveLength(3);
      expect(sent.length - before).toBe(2);
    } finally {
      await clearSetting('ai.daily_limit');
    }
  });

  it('serves the same text from the cache without calling the provider again', async () => {
    const text = `fry mustard seeds ${tag()}`;
    expect((await improve(text)).statusCode).toBe(200);
    const calls = sent.length;
    const again = await improve(text);
    expect(again.statusCode).toBe(200);
    expect(sent).toHaveLength(calls);
  });

  it('stops at the daily limit with a clear reason', async () => {
    // Two more than the uses so far today (cache hits do not count).
    await setSetting('ai.daily_limit', (await usedToday()) + 2);
    try {
      expect((await improve(`one ${tag()}`)).statusCode).toBe(200);
      expect((await improve(`two ${tag()}`)).statusCode).toBe(200);
      const over = await improve(`three ${tag()}`);
      expect(over.statusCode).toBe(503);
      expect(over.json<{ error: string; issues: { message: string }[] }>()).toMatchObject({
        error: 'ai_unavailable',
        issues: [{ message: 'daily_limit' }],
      });
    } finally {
      await clearSetting('ai.daily_limit');
    }
  });

  it('stops when the month’s budget is spent, when switched off, and when the provider fails', async () => {
    // Room under the daily limit, so the reason is the one under test.
    await setSetting('ai.daily_limit', 1000);
    await setSetting('ai.monthly_stop_paise', 1);
    try {
      expect(await reason(`budget ${tag()}`)).toBe('budget');
    } finally {
      await clearSetting('ai.monthly_stop_paise');
    }
    await setSetting('ai.enabled', false);
    try {
      expect(await reason(`off ${tag()}`)).toBe('off');
    } finally {
      await clearSetting('ai.enabled');
    }
    failNext = true;
    expect(await reason(`down ${tag()}`)).toBe('provider');
    await clearSetting('ai.daily_limit');
  });

  it('says AI is unavailable when the server has no provider', async () => {
    const plain = await startApp();
    try {
      const cookie = (await signIn(plain, a, student)).cookie;
      const answer = await plain.inject(a.host, {
        method: 'POST',
        url: `/api/records/${recordId}/improve`,
        cookie,
        payload: { text: `plain ${tag()}` },
      });
      expect(answer.statusCode).toBe(503);
      expect(answer.json<{ issues: { message: string }[] }>().issues[0]?.message).toBe('off');
    } finally {
      await plain.close();
    }
  });

  it('never sends a classmate’s or a teacher’s name either (audit A11)', async () => {
    const t = tag();
    const classmateName = `Meera Kulkarni${t}`;
    const chefName = `Suresh Naik${t}`;
    await runWithTenant(a.id, async () => {
      await db.updateTable('users').set({ name: classmateName }).where('id', '=', peerId).execute();
      await db.updateTable('users').set({ name: chefName }).where('id', '=', principalId).execute();
    });
    // Its own tap: the later tests count the day's taps as they were.
    await setSetting('ai.daily_limit', (await usedToday()) + 1);
    const answer = await improve(
      `Chef ${chefName} showed us the roux; ${classmateName} and I plated 12 portions. Later Meera helped and Naik${t} tasted. Notes ${t}`,
    ).finally(() => clearSetting('ai.daily_limit'));
    expect(answer.statusCode).toBe(200);
    const out = sent.at(-1) ?? '';
    expect(out).toContain('plated 12 portions');
    for (const word of [chefName, classmateName, `Kulkarni${t}`, `Naik${t}`, 'Meera', 'Suresh'])
      expect(out).not.toContain(word);
    // The student gets their own words back.
    expect(answer.json<{ improved: string }>().improved).toContain(classmateName);
  });

  it('does not let signed-out calls use up the college’s limit (audit A38)', async () => {
    const zero = '00000000-0000-0000-0000-000000000000';
    for (let i = 0; i < 31; i++) {
      const refused = await app.inject(a.host, {
        method: 'POST',
        url: `/api/records/${zero}/improve`,
        payload: { text: 'x' },
      });
      expect(refused.statusCode).toBe(401);
    }
    await setSetting('ai.daily_limit', (await usedToday()) + 1);
    try {
      expect((await improve(`after a flood ${tag()}`)).statusCode).toBe(200);
    } finally {
      await clearSetting('ai.daily_limit');
    }
  });

  it('still stops the college at 30 calls to the provider a minute', async () => {
    const hash = Buffer.alloc(32);
    const rows = await runWithTenant(a.id, () =>
      db
        .insertInto('ai_usage')
        .values(
          Array.from({ length: 30 }, () => ({
            user_id: principalId,
            feature: 'improve_method' as const,
            model: 'test-model',
            cost_paise: 0,
            input_hash: hash,
          })),
        )
        .returning('id')
        .execute(),
    );
    await setSetting('ai.daily_limit', 1000);
    try {
      const before = sent.length;
      const busy = await improve(`busy minute ${tag()}`);
      expect(busy.statusCode).toBe(429);
      expect(busy.json<{ error: string }>().error).toBe('rate_limited');
      expect(sent).toHaveLength(before);
    } finally {
      await clearSetting('ai.daily_limit');
      await runWithTenant(a.id, () =>
        db
          .deleteFrom('ai_usage')
          .where(
            'id',
            'in',
            rows.map((r) => r.id),
          )
          .execute(),
      );
    }
  });

  it('is only for the student’s own draft', async () => {
    expect((await improve('anything', classmate)).statusCode).toBe(404);
    await runWithTenant(a.id, () =>
      db
        .updateTable('work_records')
        .set({ status: 'submitted' })
        .where('id', '=', recordId)
        .execute(),
    );
    expect((await improve('anything')).statusCode).toBe(409);
  });
});
