// Phase 21d, what the practicals used (Kishan, 21 Dec 2026), through the API: counted when a
// sheet is submitted, once per team (the middle value of its sheets), a resubmitted sheet
// replacing its usage, a moved student recounting both teams, pieces waiting for a conversion,
// and never a student's name in the stores.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../src/modules/sessions.ts';
import {
  closeDbs,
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
let teacher: string;
let keeper: string;
let pupils: { person: Person; cookie: string }[] = [];
let units: Record<string, string> = {};
let atta = '';
let onion = '';
let dish = '';
let bakery = '';
let sessionId = '';
let batchId = '';
let lab = '';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const ok = async <T extends { statusCode: number; body: string }>(response: Promise<T>) => {
  const r = await response;
  if (r.statusCode !== 200) throw new Error(`${r.statusCode}: ${r.body}`);
  return r;
};
const stockOf = async (ingredientId: string) =>
  (await call('GET', `/api/stores/${bakery}/stock`, keeper))
    .json<{ items: { ingredientId: string; quantity: string; valuePaise: number }[] }>()
    .items.find((i) => i.ingredientId === ingredientId);

/** A student's sheet on the dish, in a team, with these lines, written and submitted. */
async function cook(
  who: number,
  team: number | 'alone' | 'ask',
  lines: { ingredientId: string; name: string; quantity: number; unit: string }[],
): Promise<string> {
  const cookie = pupils[who]?.cookie ?? '';
  const id = (
    await ok(call('POST', '/api/records', cookie, { sessionId, dishId: dish, team }))
  ).json<{
    id: string;
  }>().id;
  await ok(
    call('PUT', `/api/records/${id}/lines`, cookie, {
      lines: lines.map((l) => ({
        ingredientId: l.ingredientId,
        ingredientName: l.name,
        quantity: l.quantity,
        unitId: units[l.unit],
        miseEnPlace: null,
      })),
    }),
  );
  await ok(call('PATCH', `/api/records/${id}`, cookie, { method: 'Knead, rest, roll, cook.' }));
  await ok(call('POST', `/api/records/${id}/submit`, cookie));
  return id;
}
const attaLine = (quantity: number) => [{ ingredientId: atta, name: 'Atta', quantity, unit: 'g' }];

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, professor, storesManager, ...students] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'stores_manager'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
  ]);
  [boss, teacher, keeper] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, professor),
    strongSession(app, a, storesManager),
  ]);
  pupils = await Promise.all(
    students.map(async (person) => ({ person, cookie: (await signIn(app, a, person)).cookie })),
  );
  units = Object.fromEntries(
    (await call('GET', '/api/catalogue/units', boss))
      .json<{ id: string; code: string }[]>()
      .map((u) => [u.code, u.id]),
  );
  const ingredient = async (name: string) =>
    (
      await ok(call('POST', '/api/catalogue/ingredients', boss, { name, defaultUnitId: units.kg }))
    ).json<{ id: string }>().id;
  [atta, onion] = await Promise.all([ingredient('Atta'), ingredient('Onion')]);
  dish = (
    await ok(
      call('POST', '/api/catalogue/dishes', boss, {
        code: 'CHP',
        name: 'Chapati',
        basePax: 4,
        lines: [{ ingredientId: atta, quantity: 500, unitId: units.g }],
      }),
    )
  ).json<{ id: string }>().id;
  const programmeId = (
    await ok(
      call('POST', '/api/academic/programmes', boss, {
        name: 'Usage programme',
        code: 'USG',
        durationSemesters: 6,
      }),
    )
  ).json<{ id: string }>().id;
  batchId = (
    await ok(
      call('POST', '/api/academic/batches', boss, {
        programmeId,
        name: 'Usage batch',
        startYear: 2026,
        courseEndsOn: '2029-05-31',
      }),
    )
  ).json<{ id: string }>().id;
  await ok(
    call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: professor.id }),
  );
  for (const p of pupils)
    await ok(call('POST', `/api/people/${p.person.id}/batch`, boss, { batchId }));
  // The stores: on; the bakery store, kept by the Stores Manager, serves the bakery lab.
  await ok(call('PUT', '/api/settings/stores', boss, { enabled: true }));
  bakery = (await ok(call('POST', '/api/stores', boss, { name: 'Bakery store' }))).json<{
    id: string;
  }>().id;
  await ok(call('PUT', `/api/stores/${bakery}/managers`, boss, { userIds: [storesManager.id] }));
  lab = (await ok(call('POST', '/api/labs', boss, { name: 'Bakery lab' }))).json<{
    id: string;
  }>().id;
  await ok(call('PUT', `/api/labs/${lab}/store`, boss, { storeId: bakery }));
  // 10 kg of atta for ₹500 (5 paise a gram), 5 kg of onion for ₹200.
  await ok(
    call('POST', `/api/stores/${bakery}/receipts`, keeper, {
      receivedOn: todayIn('Asia/Kolkata'),
      lines: [
        { ingredientId: atta, quantity: 10, unitId: units.kg, pricePaise: 50_000 },
        { ingredientId: onion, quantity: 5, unitId: units.kg, pricePaise: 20_000 },
      ],
    }),
  );
  sessionId = (
    await ok(
      call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId,
        labId: lab,
        scheduledOn: todayIn('Asia/Kolkata'),
        startTime: '08:00',
        items: [{ dishId: dish, teamSize: 4 }],
      }),
    )
  ).json<{ id: string }>().id;
  await ok(call('POST', `/api/sessions/${sessionId}/upload-window`, boss, { minutes: 240 }));
  await ok(call('PUT', '/api/settings/practicals', boss, { pickingMinutes: 0 }));
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

let alone = '';

describe('Phase 21d: what the practicals used', () => {
  let together = '';
  let partner = '';

  it('counts a team once, at the middle of its sheets, and a student cooking alone apart', async () => {
    together = await cook(0, 'ask', attaLine(500));
    expect((await stockOf(atta))?.quantity).toBe('9500.000');
    partner = await cook(1, 1, attaLine(600));
    // Two sheets of one cooking: 550 g, not 1.1 kg.
    expect(await stockOf(atta)).toMatchObject({ quantity: '9450.000', valuePaise: 47_250 });
    alone = await cook(2, 'alone', attaLine(400));
    expect((await stockOf(atta))?.quantity).toBe('9050.000');
  });

  it('replaces a returned sheet’s usage when it is submitted again', async () => {
    await ok(call('POST', `/api/records/${partner}/return`, teacher, { note: 'Check the atta.' }));
    const cookie = pupils[1]?.cookie ?? '';
    await ok(
      call('PUT', `/api/records/${partner}/lines`, cookie, {
        lines: [
          {
            ingredientId: atta,
            ingredientName: 'Atta',
            quantity: 700,
            unitId: units.g,
            miseEnPlace: null,
          },
        ],
      }),
    );
    await ok(call('POST', `/api/records/${partner}/submit`, cookie));
    // Team 1 is now 500 g and 700 g: 600 g; with the 400 g cooked alone, 1 kg in all.
    expect((await stockOf(atta))?.quantity).toBe('9000.000');
  });

  it('counts both teams again when the professor moves a student', async () => {
    await ok(call('POST', `/api/records/${alone}/team`, teacher, { team: 1 }));
    // One team of three: 500, 700 and 400 g, the middle is 500 g; the team of one used nothing.
    expect(await stockOf(atta)).toMatchObject({ quantity: '9500.000', valuePaise: 47_500 });
  });

  it('waits for a conversion when a sheet uses pieces of something kept by weight', async () => {
    await cook(3, 'alone', [{ ingredientId: onion, name: 'Onion', quantity: 2, unit: 'pc' }]);
    expect((await stockOf(onion))?.quantity).toBe('5000.000');
    const waiting = (await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json<
      {
        name: string;
        fromDimension: string;
        ownDimension: string;
        sheets: number;
        suggestion: number;
      }[]
    >();
    expect(waiting).toEqual([
      expect.objectContaining({
        name: 'Onion',
        fromDimension: 'count',
        ownDimension: 'mass',
        sheets: 1,
        suggestion: 100,
      }),
    ]);
    // A student cannot set it; the Stores Manager can, and the waiting line is counted at once.
    const set = (cookie: string) =>
      call('PUT', `/api/ingredients/${onion}/conversions`, cookie, {
        fromDimension: 'count',
        factor: 100,
      });
    expect((await set(pupils[0]?.cookie ?? '')).statusCode).toBe(403);
    expect((await set(keeper)).json()).toEqual({ counted: 1 });
    expect(await stockOf(onion)).toMatchObject({ quantity: '4800.000', valuePaise: 19_200 });
    expect((await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json()).toEqual([]);
  });

  it('names the practical, the dish and the team in the stores, never a student; usage is not undone by hand', async () => {
    const history = (await call('GET', `/api/stores/${bakery}/stock/${atta}`, keeper)).json<
      {
        id: string;
        kind: string;
        by: string | null;
        practical: { dish: string; team: number } | null;
      }[]
    >();
    const used = history.filter((e) => e.kind === 'used');
    expect(used.length).toBeGreaterThan(0);
    for (const e of used) {
      expect(e.by).toBeNull();
      expect(e.practical).toMatchObject({ dish: 'Chapati' });
    }
    const everything = JSON.stringify([
      history,
      (await call('GET', `/api/stores/${bakery}/stock`, keeper)).json(),
      (await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json(),
    ]);
    for (const p of pupils) {
      expect(everything).not.toContain(p.person.id);
      expect(everything).not.toContain(p.person.email);
    }
    const undo = await call(
      'POST',
      `/api/stores/${bakery}/entries/${used[0]?.id}/correct`,
      keeper,
      {
        reason: 'Try',
      },
    );
    expect(undo.statusCode).toBe(400);
    void together;
  });

  it('never counts a practical cooked before the stores were turned on (review)', async () => {
    const before = await stockOf(atta);
    const old = (
      await ok(
        call('POST', '/api/sessions', boss, {
          kind: 'kitchen_lab',
          batchId,
          labId: lab,
          scheduledOn: todayIn('Asia/Kolkata', new Date(Date.now() - 86_400_000)),
          startTime: '08:00',
          items: [{ dishId: dish, teamSize: 4 }],
        }),
      )
    ).json<{ id: string }>().id;
    const saved = sessionId;
    sessionId = old;
    try {
      await cook(0, 'ask', attaLine(900));
    } finally {
      sessionId = saved;
    }
    expect((await stockOf(atta))?.quantity).toBe(before?.quantity);
  });

  it('keeps a team’s usage in the store its food came from when the lab is given another store (review)', async () => {
    const before = await stockOf(atta);
    const main = (await call('GET', '/api/stores', boss))
      .json<{
        stores: { id: string; isDefault: boolean }[];
      }>()
      .stores.find((x) => x.isDefault)?.id;
    await ok(call('PUT', `/api/labs/${lab}/store`, boss, { storeId: null }));
    try {
      // The team counted again (a move back and forth) stays with the bakery store.
      await ok(call('POST', `/api/records/${alone}/team`, teacher, { team: 'alone' }));
      await ok(call('POST', `/api/records/${alone}/team`, teacher, { team: 1 }));
      expect((await stockOf(atta))?.quantity).toBe(before?.quantity);
      const inMain = (await call('GET', `/api/stores/${main}/stock`, boss))
        .json<{ items: { ingredientId: string; recorded: boolean }[] }>()
        .items.find((i) => i.ingredientId === atta);
      expect(inMain?.recorded).toBe(false);
    } finally {
      await ok(call('PUT', `/api/labs/${lab}/store`, boss, { storeId: bakery }));
    }
  });
});
