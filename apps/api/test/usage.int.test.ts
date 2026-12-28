// Phase 21d, what the practicals used (Kishan, 21 Dec 2026), through the API: counted when a
// sheet is submitted, once per team (the middle value of its sheets), a resubmitted sheet
// replacing its usage, a moved student recounting both teams, pieces waiting for a conversion,
// and never a student's name in the stores.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { milli } from '@praxis/shared';
import { todayIn } from '../src/modules/sessions.ts';
import { recountStores } from '../src/stock-usage.ts';
import { runWithTenant } from '@praxis/db';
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
    const waiting = (await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json<{
      items: {
        name: string;
        fromDimension: string;
        ownDimension: string;
        sheets: number;
        suggestion: number;
      }[];
    }>().items;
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
    // Counted at once, and none left for another round (audit A74).
    expect((await set(keeper)).json()).toEqual({ counted: 1, left: 0 });
    expect(await stockOf(onion)).toMatchObject({ quantity: '4800.000', valuePaise: 19_200 });
    expect((await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json()).toEqual({
      items: [],
      capped: false,
    });
  });

  it('names the practical, the dish and the team in the stores, never a student; usage is not undone by hand', async () => {
    const history = (await call('GET', `/api/stores/${bakery}/stock/${atta}`, keeper)).json<{
      items: {
        id: string;
        kind: string;
        by: string | null;
        practical: { dish: string; team: number } | null;
      }[];
    }>().items;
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

describe('Phase 21e: minimums, the coming practicals, and the price a sheet starts with', () => {
  it('marks an ingredient low below its minimum, which only a keeper sets', async () => {
    const set = (cookie: string, quantity: number | null) =>
      call('PUT', `/api/stores/${bakery}/stock/${atta}/minimum`, cookie, {
        quantity,
        unitId: quantity === null ? null : units.kg,
      });
    expect((await set(pupils[0]?.cookie ?? '', 20)).statusCode).toBe(403);
    expect((await set(keeper, 20)).json()).toEqual({ minQuantity: '20000.000' });
    const item = async () =>
      (await call('GET', `/api/stores/${bakery}/stock`, keeper))
        .json<{ items: { ingredientId: string; minQuantity: string | null; low: boolean }[] }>()
        .items.find((i) => i.ingredientId === atta);
    expect(await item()).toMatchObject({ minQuantity: '20000.000', low: true });
    // A minimum in a unit of another kind is refused.
    expect(
      (
        await call('PUT', `/api/stores/${bakery}/stock/${atta}/minimum`, keeper, {
          quantity: 2,
          unitId: units.pc,
        })
      ).statusCode,
    ).toBe(400);
    expect((await set(keeper, 1)).json()).toEqual({ minQuantity: '1000.000' });
    expect((await item())?.low).toBe(false);
    expect((await set(keeper, null)).json()).toEqual({ minQuantity: null });
    expect(await item()).toMatchObject({ minQuantity: null, low: false });
  });

  it('estimates what the coming practicals need, each dish once at its pax, and names no student', async () => {
    const tomorrow = todayIn('Asia/Kolkata', new Date(Date.now() + 86_400_000));
    await ok(
      call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId,
        labId: lab,
        scheduledOn: tomorrow,
        startTime: '09:00',
        pax: 40,
        items: [{ dishId: dish, teamSize: 4 }],
      }),
    );
    const coming = (await call('GET', `/api/stores/${bakery}/upcoming`, keeper)).json<{
      practicals: { on: string; batch: string; dishes: string[]; notEstimated: string[] }[];
      needs: { ingredientId: string; need: string; inStock: string }[];
    }>();
    const day = coming.practicals.find((p) => p.on === tomorrow);
    expect(day).toMatchObject({ batch: 'Usage batch', dishes: ['Chapati'], notEstimated: [] });
    // Chapati is 500 g of atta for 4: for 40, 5 kg (today's practical too, at the recipe's pax).
    const attaNeed = coming.needs.find((n) => n.ingredientId === atta);
    expect(Number(attaNeed?.need)).toBeGreaterThanOrEqual(5000);
    expect(JSON.stringify(coming)).not.toContain(pupils[0]?.person.email ?? '@');
    expect(
      (await call('GET', `/api/stores/${bakery}/upcoming`, pupils[0]?.cookie ?? '')).statusCode,
    ).toBe(403);
    // A recipe line in pieces of something kept by weight, with no weight set: named, not hidden.
    const butter = (
      await ok(
        call('POST', '/api/catalogue/ingredients', boss, {
          name: 'Butter',
          defaultUnitId: units.kg,
        }),
      )
    ).json<{ id: string }>().id;
    await ok(
      call('PATCH', `/api/catalogue/dishes/${dish}`, boss, {
        code: 'CHP',
        name: 'Chapati',
        basePax: 4,
        lines: [
          { ingredientId: atta, quantity: 500, unitId: units.g },
          { ingredientId: butter, quantity: 2, unitId: units.pc },
        ],
        updatedAt: (await call('GET', `/api/catalogue/dishes/${dish}`, boss)).json<{
          updatedAt: string;
        }>().updatedAt,
      }),
    );
    const again = (await call('GET', `/api/stores/${bakery}/upcoming`, keeper)).json<{
      notEstimated: string[];
    }>();
    expect(again.notEstimated).toEqual(['Butter']);
  });

  it('leaves out the practicals of a batch archived before its practicals were cancelled (review of A58)', async () => {
    const programmeId = (
      await runWithTenant(a.id, () =>
        db
          .selectFrom('batches')
          .select('programme_id')
          .where('id', '=', batchId)
          .executeTakeFirstOrThrow(),
      )
    ).programme_id;
    const gone = (
      await ok(
        call('POST', '/api/academic/batches', boss, {
          programmeId,
          name: 'Archived usage batch',
          startYear: 2026,
          courseEndsOn: '2029-05-31',
        }),
      )
    ).json<{ id: string }>().id;
    const inTwo = todayIn('Asia/Kolkata', new Date(Date.now() + 2 * 86_400_000));
    await ok(
      call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId: gone,
        labId: lab,
        scheduledOn: inTwo,
        startTime: '15:00',
        pax: 40,
        items: [{ dishId: dish, teamSize: 4 }],
      }),
    );
    // Archived as a batch was before the archive cancelled its practicals.
    await runWithTenant(a.id, () =>
      db.updateTable('batches').set({ status: 'archived' }).where('id', '=', gone).execute(),
    );
    const coming = (await call('GET', `/api/stores/${bakery}/upcoming`, keeper)).json<{
      practicals: { batch: string }[];
    }>();
    expect(coming.practicals.map((p) => p.batch)).not.toContain('Archived usage batch');
  });

  it('starts a student’s sheet with the price the principal chose: the Catalogue’s, the store’s, or none', async () => {
    let ahead = 2;
    const rateOn = async (mode: string) => {
      await ok(call('PUT', '/api/settings/stores', boss, { enabled: true, defaultRate: mode }));
      // A fresh practical, so each student's sheet is new.
      const id = (
        await ok(
          call('POST', '/api/sessions', boss, {
            kind: 'kitchen_lab',
            batchId,
            labId: lab,
            // Each on a day of its own, so no booking clashes with another in the lab.
            scheduledOn: todayIn('Asia/Kolkata', new Date(Date.now() + ahead++ * 86_400_000)),
            startTime: '10:00',
            items: [{ dishId: dish, teamSize: 4 }],
          }),
        )
      ).json<{ id: string }>().id;
      const sheet = (
        await ok(
          call('POST', '/api/records', pupils[0]?.cookie ?? '', { sessionId: id, dishId: dish }),
        )
      ).json<{ id: string }>().id;
      return (await call('GET', `/api/records/${sheet}`, pupils[0]?.cookie ?? '')).json<{
        lines: { rate: { pricePaise: number; quantity: number; unitId: string } | null }[];
      }>().lines[0]?.rate;
    };
    // The Catalogue has no rate for atta: nothing to start with.
    expect(await rateOn('catalogue')).toBeNull();
    // The store paid ₹500 for 10 kg: ₹50 a kilo, as 1000 g.
    expect(await rateOn('store')).toMatchObject({
      pricePaise: 5000,
      quantity: 1000,
      unitId: units.g,
    });
    expect(await rateOn('none')).toBeNull();
    expect((await call('GET', '/api/settings/stores', boss)).json()).toEqual({
      enabled: true,
      defaultRate: 'none',
    });
    // Switching the stores alone keeps the choice (review).
    await ok(call('PUT', '/api/settings/stores', boss, { enabled: true }));
    expect((await call('GET', '/api/settings/stores', boss)).json()).toMatchObject({
      defaultRate: 'none',
    });
    // Only the principal chooses.
    expect(
      (await call('PUT', '/api/settings/stores', keeper, { enabled: true, defaultRate: 'store' }))
        .statusCode,
    ).toBe(403);
    await ok(
      call('PUT', '/api/settings/stores', boss, { enabled: true, defaultRate: 'catalogue' }),
    );
  });
});

/** A new student of the batch, at the end of `pupils`; returns their index. */
const another = async () => {
  const person = await newPerson(a, 'student');
  await ok(call('POST', `/api/people/${person.id}/batch`, boss, { batchId }));
  pupils.push({ person, cookie: (await signIn(app, a, person)).cookie });
  return pupils.length - 1;
};

describe('Audit A2 and A3: what a sheet may take from the stores', () => {
  // A practical of its own: the first one's places are all taken.
  beforeAll(async () => {
    sessionId = (
      await ok(
        call('POST', '/api/sessions', boss, {
          kind: 'kitchen_lab',
          batchId,
          labId: lab,
          scheduledOn: todayIn('Asia/Kolkata'),
          startTime: '14:00',
          items: [{ dishId: dish, teamSize: 40 }],
        }),
      )
    ).json<{ id: string }>().id;
    await ok(call('POST', `/api/sessions/${sessionId}/upload-window`, boss, { minutes: 240 }));
  });

  it('does not take from the store more than a sheet could have used, and lists it for the keeper (A2)', async () => {
    const before = (await stockOf(atta))?.quantity;
    // 999 kg of atta for a dish of 4: a slip of kg for g, or worse.
    await cook(await another(), 'alone', [
      { ingredientId: atta, name: 'Atta', quantity: 999, unit: 'kg' },
    ]);
    expect((await stockOf(atta))?.quantity).toBe(before);
    const waiting = (await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json<{
      items: { ingredientId: string | null; name: string; tooMuch: boolean; sheets: number }[];
    }>().items;
    expect(waiting).toContainEqual(
      expect.objectContaining({ ingredientId: atta, name: 'Atta', tooMuch: true, sheets: 1 }),
    );
    // A smaller slip is caught too: 30 kg where the recipe has 500 g for the same 4 guests, under
    // the per-guest limit (40 kg) and above 50 times the recipe (25 kg).
    const mid = (await stockOf(atta))?.quantity;
    await cook(await another(), 'alone', [
      { ingredientId: atta, name: 'Atta', quantity: 30, unit: 'kg' },
    ]);
    expect((await stockOf(atta))?.quantity).toBe(mid);
    // And the keeper sees it in the list, with the first (review).
    expect(
      (await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json<{
        items: { ingredientId: string | null; tooMuch: boolean; sheets: number }[];
      }>().items,
    ).toContainEqual(expect.objectContaining({ ingredientId: atta, tooMuch: true, sheets: 2 }));
    // Something not on the dish's recipe has only the limit a guest: 50 kg of onion for 4 guests
    // (12.5 kg a guest) is not taken and is listed; 30 kg (7.5 kg a guest) is taken.
    const onionBefore = milli((await stockOf(onion))?.quantity ?? '0');
    await cook(await another(), 'alone', [
      { ingredientId: onion, name: 'Onion', quantity: 50, unit: 'kg' },
    ]);
    expect(milli((await stockOf(onion))?.quantity ?? '0')).toBe(onionBefore);
    expect(
      (await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json<{
        items: { ingredientId: string | null; tooMuch: boolean }[];
      }>().items,
    ).toContainEqual(expect.objectContaining({ ingredientId: onion, tooMuch: true }));
    await cook(await another(), 'alone', [
      { ingredientId: onion, name: 'Onion', quantity: 30, unit: 'kg' },
    ]);
    expect(milli((await stockOf(onion))?.quantity ?? '0')).toBe(onionBefore - 30_000_000n);
    // A real quantity on the next sheet is counted as before.
    await cook(await another(), 'alone', attaLine(300));
    expect(milli((await stockOf(atta))?.quantity ?? '0')).toBe(milli(before ?? '0') - 300_000n);
  });

  it('counts a typed line once its request is resolved to a Catalogue item (A3)', async () => {
    const who = await another();
    const cookie = pupils[who]?.cookie ?? '';
    const id = (
      await ok(call('POST', '/api/records', cookie, { sessionId, dishId: dish, team: 'alone' }))
    ).json<{ id: string }>().id;
    const name = `Kasuri methi ${Date.now() % 100000}`;
    await ok(
      call('PUT', `/api/records/${id}/lines`, cookie, {
        lines: [
          {
            ingredientId: null,
            ingredientName: name,
            quantity: 50,
            unitId: units.g,
            miseEnPlace: null,
            requestIt: true,
          },
        ],
      }),
    );
    await ok(call('PATCH', `/api/records/${id}`, cookie, { method: 'Dry roast and crush.' }));
    await ok(call('POST', `/api/records/${id}/submit`, cookie));
    const before = milli((await stockOf(onion))?.quantity ?? '0');
    const request = (await call('GET', '/api/ingredient-requests', boss))
      .json<{ requests: { id: string; name: string }[] }>()
      .requests.find((r) => r.name === name);
    expect(request).toBeDefined();
    await ok(
      call('POST', `/api/ingredient-requests/${request?.id}/resolve`, boss, {
        action: 'merge',
        ingredientId: onion,
      }),
    );
    // Linked to the onion kept by weight: 50 g is taken now, not at some later resync.
    expect(milli((await stockOf(onion))?.quantity ?? '0')).toBe(before - 50_000n);
  });
});

describe('Audit A4: a bunch, a sprig and a pinch are not one piece', () => {
  it('waits for a conversion when a sheet uses sprigs of something kept by the bunch', async () => {
    const leaves = (
      await ok(
        call('POST', '/api/catalogue/ingredients', boss, {
          name: `Curry leaves ${Date.now() % 100000}`,
          defaultUnitId: units.bunch,
        }),
      )
    ).json<{ id: string }>().id;
    await ok(
      call('POST', `/api/stores/${bakery}/receipts`, keeper, {
        receivedOn: todayIn('Asia/Kolkata'),
        lines: [{ ingredientId: leaves, quantity: 10, unitId: units.bunch, pricePaise: 10_000 }],
      }),
    );
    // A sprig is not a bunch: the stock cannot be entered in sprigs either.
    const wrong = await call('POST', `/api/stores/${bakery}/adjustments`, keeper, {
      kind: 'wastage',
      ingredientId: leaves,
      quantity: 2,
      unitId: units.sprig,
      reason: 'Wilted',
    });
    expect(wrong.statusCode).toBe(400);
    await cook(await another(), 'alone', [
      { ingredientId: leaves, name: 'Curry leaves', quantity: 2, unit: 'sprig' },
    ]);
    expect((await stockOf(leaves))?.quantity).toBe('10.000');
    const waiting = (await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json<{
      items: {
        ingredientId: string | null;
        fromDimension: string | null;
        ownDimension: string | null;
      }[];
    }>().items;
    expect(waiting).toContainEqual(
      expect.objectContaining({
        ingredientId: leaves,
        fromDimension: 'sprig',
        ownDimension: 'bunch',
      }),
    );
    // Ten sprigs to the bunch: the two sprigs are a fifth of a bunch.
    expect(
      (
        await call('PUT', `/api/ingredients/${leaves}/conversions`, keeper, {
          fromDimension: 'sprig',
          factor: 0.1,
        })
      ).json(),
    ).toEqual({ counted: 1, left: 0 });
    expect((await stockOf(leaves))?.quantity).toBe('9.800');
  });
});

describe('Admin stores:recount (review of the audit fixes)', () => {
  // A practical under way since midnight, so the shelf count below comes after its start at any hour.
  beforeAll(async () => {
    sessionId = (
      await ok(
        call('POST', '/api/sessions', boss, {
          kind: 'kitchen_lab',
          batchId,
          labId: lab,
          scheduledOn: todayIn('Asia/Kolkata'),
          startTime: '00:00',
          items: [{ dishId: dish, teamSize: 40 }],
          bookAnyway: true,
        }),
      )
    ).json<{ id: string }>().id;
  });

  it('lists, then gives back, what an over-limit sheet took before the limit, once', async () => {
    const before = (await stockOf(atta))?.quantity ?? '0';
    // As an older release left it: a sheet of 999 kg, its usage taken in full.
    const big = await cook(await another(), 'alone', [
      { ingredientId: atta, name: 'Atta', quantity: 999, unit: 'kg' },
    ]);
    await runWithTenant(a.id, async () => {
      const r = await db
        .selectFrom('work_records')
        .select(['session_id', 'dish_id', 'team_no'])
        .where('id', '=', big)
        .executeTakeFirstOrThrow();
      await db
        .insertInto('stock_entries')
        .values({
          store_id: bakery,
          ingredient_id: atta,
          kind: 'used',
          quantity: '-999000',
          value_paise: '-4995000',
          session_id: r.session_id,
          dish_id: r.dish_id ?? '',
          team_no: r.team_no,
          created_by: null,
        })
        .execute();
    });
    expect(milli((await stockOf(atta))?.quantity ?? '0')).toBe(milli(before) - 999_000_000n);
    // A dry run says what would change and keeps nothing.
    const dry = await runWithTenant(a.id, () => recountStores(db));
    expect(dry.enabled).toBe(true);
    expect(dry.changes).toContainEqual(
      expect.objectContaining({
        ingredient: 'Atta',
        change: 999_000_000n,
        stock: 999_000_000n,
        countedSince: false,
      }),
    );
    expect(milli((await stockOf(atta))?.quantity ?? '0')).toBe(milli(before) - 999_000_000n);
    const done = await runWithTenant(a.id, () => recountStores(db, true));
    expect(done.changes).toContainEqual(
      expect.objectContaining({ ingredient: 'Atta', change: 999_000_000n }),
    );
    expect((await stockOf(atta))?.quantity).toBe(before);
    // A second run changes nothing.
    expect((await runWithTenant(a.id, () => recountStores(db, true))).changes).toEqual([]);
    // A shelf counted after the practical started already took it in, and is marked so: onion over
    // the limit, taken by an older release, then its shelf counted (at what the register says).
    const sheet = await cook(await another(), 'alone', [
      { ingredientId: onion, name: 'Onion', quantity: 60, unit: 'kg' },
    ]);
    await runWithTenant(a.id, async () => {
      const r = await db
        .selectFrom('work_records')
        .select(['session_id', 'dish_id', 'team_no'])
        .where('id', '=', sheet)
        .executeTakeFirstOrThrow();
      await db
        .insertInto('stock_entries')
        .values({
          store_id: bakery,
          ingredient_id: onion,
          kind: 'used',
          quantity: '-1000',
          value_paise: '-4000',
          session_id: r.session_id,
          dish_id: r.dish_id ?? '',
          team_no: r.team_no,
          created_by: null,
        })
        .execute();
    });
    await ok(
      call('POST', `/api/stores/${bakery}/receipts`, keeper, {
        receivedOn: todayIn('Asia/Kolkata'),
        lines: [{ ingredientId: onion, quantity: 100, unitId: units.kg, pricePaise: 400_000 }],
      }),
    );
    const shelf = milli((await stockOf(onion))?.quantity ?? '0');
    expect(shelf > 0n).toBe(true);
    await ok(
      call('POST', `/api/stores/${bakery}/adjustments`, keeper, {
        kind: 'count',
        ingredientId: onion,
        quantity: Number(shelf) / 1_000_000,
        unitId: units.kg,
      }),
    );
    expect((await runWithTenant(a.id, () => recountStores(db))).changes).toContainEqual(
      expect.objectContaining({ ingredient: 'Onion', change: 1_000_000n, countedSince: true }),
    );
    // Kept, the practicals' usage is put right and the stock stays as the shelf was counted, the
    // count's share of the change beside it in the register (audit A7); and only once.
    const counted = await runWithTenant(a.id, () => recountStores(db, true));
    expect(counted.changes).toContainEqual(
      expect.objectContaining({
        ingredient: 'Onion',
        change: 1_000_000n,
        stock: 0n,
        countedSince: true,
      }),
    );
    expect(milli((await stockOf(onion))?.quantity ?? '0')).toBe(shelf);
    const history = (await call('GET', `/api/stores/${bakery}/stock/${onion}`, keeper)).json<{
      items: { kind: string; quantity: string; practical: object | null; by: string | null }[];
    }>().items;
    expect(history.slice(0, 2)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'used', quantity: '1000.000', by: null }),
        expect.objectContaining({ kind: 'count', quantity: '-1000.000', by: null }),
      ]),
    );
    expect((await runWithTenant(a.id, () => recountStores(db, true))).changes).toEqual([]);
  });
});

describe('Audit A19: the newest delivery is the bill of the latest date', () => {
  it('starts a sheet at the latest bill’s price, and values stock below nothing at it, whenever each was entered', async () => {
    const jaggery = (
      await ok(
        call('POST', '/api/catalogue/ingredients', boss, {
          name: `Jaggery ${Date.now() % 100000}`,
          defaultUnitId: units.kg,
        }),
      )
    ).json<{ id: string }>().id;
    const chikki = (
      await ok(
        call('POST', '/api/catalogue/dishes', boss, {
          code: `CK-${Date.now() % 100000}`,
          name: 'Chikki',
          basePax: 4,
          lines: [{ ingredientId: jaggery, quantity: 200, unitId: units.g }],
        }),
      )
    ).json<{ id: string }>().id;
    const receive = (on: string, pricePaise: number) =>
      ok(
        call('POST', `/api/stores/${bakery}/receipts`, keeper, {
          receivedOn: on,
          lines: [{ ingredientId: jaggery, quantity: 1, unitId: units.kg, pricePaise }],
        }),
      );
    // Today's bill at ₹60 a kilo; then a bill of 20 days ago at ₹40, entered after it.
    await receive(todayIn('Asia/Kolkata'), 6000);
    await receive(todayIn('Asia/Kolkata', new Date(Date.now() - 20 * 86_400_000)), 4000);
    await ok(call('PUT', '/api/settings/stores', boss, { enabled: true, defaultRate: 'store' }));
    try {
      const practical = (
        await ok(
          call('POST', '/api/sessions', boss, {
            kind: 'kitchen_lab',
            batchId,
            labId: lab,
            scheduledOn: todayIn('Asia/Kolkata', new Date(Date.now() + 20 * 86_400_000)),
            startTime: '10:00',
            items: [{ dishId: chikki, teamSize: 4 }],
          }),
        )
      ).json<{ id: string }>().id;
      const cookie = pupils[0]?.cookie ?? '';
      const sheet = (
        await ok(call('POST', '/api/records', cookie, { sessionId: practical, dishId: chikki }))
      ).json<{ id: string }>().id;
      const line = (await call('GET', `/api/records/${sheet}`, cookie)).json<{
        lines: { rate: { pricePaise: number; quantity: number } | null }[];
      }>().lines[0];
      expect(line?.rate).toMatchObject({ pricePaise: 6000, quantity: 1000 });
    } finally {
      await ok(
        call('PUT', '/api/settings/stores', boss, { enabled: true, defaultRate: 'catalogue' }),
      );
    }
    // Both kilos go, then one more: the kilo below nothing is valued at the latest bill's ₹60.
    const waste = (quantity: number) =>
      ok(
        call('POST', `/api/stores/${bakery}/adjustments`, keeper, {
          kind: 'wastage',
          ingredientId: jaggery,
          quantity,
          unitId: units.kg,
          reason: 'Damp',
        }),
      );
    await waste(2);
    await waste(1);
    expect(await stockOf(jaggery)).toMatchObject({ quantity: '-1000.000', valuePaise: -6000 });
  });
});

describe('Audit A53: a price the sheet started with from the store', () => {
  it('stays the college’s when the table is saved with it unchanged', async () => {
    await ok(call('PUT', '/api/settings/stores', boss, { enabled: true, defaultRate: 'store' }));
    try {
      const practical = (
        await ok(
          call('POST', '/api/sessions', boss, {
            kind: 'kitchen_lab',
            batchId,
            labId: lab,
            scheduledOn: todayIn('Asia/Kolkata', new Date(Date.now() + 21 * 86_400_000)),
            startTime: '10:00',
            items: [{ dishId: dish, teamSize: 4 }],
          }),
        )
      ).json<{ id: string }>().id;
      const cookie = pupils[0]?.cookie ?? '';
      const sheet = (
        await ok(call('POST', '/api/records', cookie, { sessionId: practical, dishId: dish }))
      ).json<{ id: string }>().id;
      interface Line {
        id: string;
        ingredientId: string | null;
        ingredientName: string;
        unitId: string | null;
        version: number;
        rate: { pricePaise: number; quantity: number; unitId: string; source: string } | null;
      }
      const lines = async () =>
        (await call('GET', `/api/records/${sheet}`, cookie)).json<{ lines: Line[] }>().lines;
      const [first] = await lines();
      expect(first?.rate?.source).toBe('college');
      // The screen saves the table as it shows it: one quantity changed, the price as it was.
      await ok(
        call('PUT', `/api/records/${sheet}/lines`, cookie, {
          lines: [
            {
              id: first?.id,
              ingredientId: first?.ingredientId,
              ingredientName: first?.ingredientName,
              quantity: 650,
              unitId: first?.unitId,
              miseEnPlace: null,
              isManual: true,
              version: first?.version,
              rate: first?.rate,
            },
          ],
        }),
      );
      const [after] = await lines();
      expect(after).toMatchObject({ rate: { ...first?.rate, source: 'college' } });
      // A price the student changes is theirs, whatever it says it is.
      await ok(
        call('PUT', `/api/records/${sheet}/lines`, cookie, {
          lines: [
            {
              id: after?.id,
              ingredientId: after?.ingredientId,
              ingredientName: after?.ingredientName,
              quantity: 650,
              unitId: after?.unitId,
              miseEnPlace: null,
              isManual: true,
              version: after?.version,
              rate: { ...after?.rate, pricePaise: 1 },
            },
          ],
        }),
      );
      expect((await lines())[0]?.rate).toMatchObject({ pricePaise: 1, source: 'other' });
    } finally {
      await ok(
        call('PUT', '/api/settings/stores', boss, { enabled: true, defaultRate: 'catalogue' }),
      );
    }
  });
});

/** A new ingredient kept by the kilogram, and its unit changed to pieces (audit A62). */
const fresh = async (name: string) =>
  (
    await ok(
      call('POST', '/api/catalogue/ingredients', boss, {
        name: `${name} ${Date.now() % 100000}`,
        defaultUnitId: units.kg,
      }),
    )
  ).json<{ id: string }>().id;
const toPieces = (id: string, extra: object = {}) =>
  call('PATCH', `/api/catalogue/ingredients/${id}`, boss, {
    defaultUnitId: units.pc,
    ...extra,
  });

describe('Audit A62: an ingredient whose unit changes to another kind', () => {
  it('is refused while a store keeps a minimum or a weight of its pieces in the old kind', async () => {
    const lemon = await fresh('Lemon');
    // A minimum of 2 kg: by the piece it would read as 2000 pieces.
    await ok(
      call('PUT', `/api/stores/${bakery}/stock/${lemon}/minimum`, keeper, {
        quantity: 2,
        unitId: units.kg,
      }),
    );
    const kept = await toPieces(lemon);
    expect(kept.statusCode).toBe(409);
    expect(kept.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe('defaultUnitId');
    await ok(
      call('PUT', `/api/stores/${bakery}/stock/${lemon}/minimum`, keeper, {
        quantity: null,
        unitId: null,
      }),
    );
    // What one piece weighs: kept by the piece, it would turn pieces into grams of pieces.
    await ok(
      call('PUT', `/api/ingredients/${lemon}/conversions`, keeper, {
        fromDimension: 'count',
        factor: 60,
      }),
    );
    expect((await toPieces(lemon)).statusCode).toBe(409);
  });

  it('leaves a college rate of the old kind out, and audits the unit and the category', async () => {
    const lime = await fresh('Lime');
    // ₹120 a kilo, then the college decides to count limes by the piece.
    await ok(
      call('POST', `/api/catalogue/ingredients/${lime}/rates`, boss, {
        pricePaise: 12_000,
        quantity: 1,
        unitId: units.kg,
      }),
    );
    const soda = (
      await ok(
        call('POST', '/api/catalogue/dishes', boss, {
          code: `LS-${Date.now() % 100000}`,
          name: 'Lime soda',
          basePax: 4,
          lines: [{ ingredientId: lime, quantity: 2, unitId: units.pc }],
        }),
      )
    ).json<{ id: string }>().id;
    expect((await toPieces(lime, { category: 'Citrus' })).statusCode).toBe(200);
    const listed = (await call('GET', '/api/catalogue/ingredients', boss))
      .json<{ id: string; rate: object | null }[]>()
      .find((i) => i.id === lime);
    expect(listed?.rate).toBeNull();
    const dishes = (await call('GET', '/api/catalogue/dishes', boss))
      .json<{ id: string; unrated: number }[]>()
      .find((d) => d.id === soda);
    expect(dishes?.unrated).toBe(1);
    // A new sheet starts with no price for it, not a price per kilo for pieces.
    const practical = (
      await ok(
        call('POST', '/api/sessions', boss, {
          kind: 'kitchen_lab',
          batchId,
          labId: lab,
          scheduledOn: todayIn('Asia/Kolkata', new Date(Date.now() + 22 * 86_400_000)),
          startTime: '10:00',
          items: [{ dishId: soda, teamSize: 4 }],
        }),
      )
    ).json<{ id: string }>().id;
    const cookie = pupils[0]?.cookie ?? '';
    const sheet = (
      await ok(call('POST', '/api/records', cookie, { sessionId: practical, dishId: soda }))
    ).json<{ id: string }>().id;
    expect(
      (await call('GET', `/api/records/${sheet}`, cookie)).json<{
        lines: { rate: object | null }[];
      }>().lines[0]?.rate,
    ).toBeNull();
    // The change says what the unit and the category were and became.
    const entry = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('entity_id', '=', lime)
        .where('action', '=', 'ingredient.updated')
        .executeTakeFirstOrThrow(),
    );
    expect(entry.before).toMatchObject({ defaultUnitId: units.kg, category: null });
    expect(entry.after).toMatchObject({ defaultUnitId: units.pc, category: 'Citrus' });
  });
});

describe('Audit A73: "Not counted yet" past 200 lines', () => {
  it('lists a line a weight would count before typed names, and says when the list is cut', async () => {
    const guava = await fresh('Guava');
    // A sheet with 200 names the Catalogue does not hold, each before "Guava" in the alphabet.
    const who = await another();
    const cookie = pupils[who]?.cookie ?? '';
    const id = (
      await ok(call('POST', '/api/records', cookie, { sessionId, dishId: dish, team: 'alone' }))
    ).json<{ id: string }>().id;
    await ok(
      call('PUT', `/api/records/${id}/lines`, cookie, {
        lines: Array.from({ length: 200 }, (_, i) => ({
          ingredientId: null,
          ingredientName: `Aaa typed ${String(i).padStart(3, '0')}`,
          quantity: 1,
          unitId: units.g,
          miseEnPlace: null,
        })),
      }),
    );
    await ok(call('PATCH', `/api/records/${id}`, cookie, { method: 'Taste and adjust.' }));
    await ok(call('POST', `/api/records/${id}/submit`, cookie));
    // Two guavas, kept by weight with no weight for one yet: the keeper can count it.
    await cook(await another(), 'alone', [
      { ingredientId: guava, name: 'Guava', quantity: 2, unit: 'pc' },
    ]);
    const listed = (await call('GET', `/api/stores/${bakery}/uncounted`, keeper)).json<{
      items: { ingredientId: string | null; fromDimension: string | null }[];
      capped: boolean;
    }>();
    expect(listed.items).toContainEqual(
      expect.objectContaining({ ingredientId: guava, fromDimension: 'count' }),
    );
    expect(listed.capped).toBe(true);
  });
});
