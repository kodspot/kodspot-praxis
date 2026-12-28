// What the practicals used, when something changes after the fact (audit of 24 Dec 2026, group
// G1), through the API: a sheet that comes after a count of the shelf (A7), a cancelled practical
// (A15), the stores switched off and on (A16), an erased student's team (A17), a practical moved
// to another lab (A18), a sheet returned for correction (A54), a weight that counts many sheets
// (A74), a store archived under a practical (A75), and a change of an ingredient's unit kind at the
// same moment as a sheet (A76).
import { runWithTenant, sql } from '@praxis/db';
import { milli } from '@praxis/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { erasePerson } from '../../worker/src/erasure.ts';
import { todayIn } from '../src/modules/sessions.ts';
import { recountStores } from '../src/stock-usage.ts';
import * as usage from '../src/modules/usage.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  signIn,
  startApp,
  strongSession,
  testZone,
  type College,
  type Person,
  type TestApp,
} from './helpers.ts';

const zone = testZone();
const DAY = 86_400_000;
let app: TestApp;
let a: College;
let boss = '';
let teacher = '';
let keeper = '';
let keeperId = '';
let units: Record<string, string> = {};
let batchId = '';
let dish = '';
let bakery = '';
let bakeryLab = '';
let main = '';
const pupils: { person: Person; cookie: string }[] = [];

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const ok = async <T extends { statusCode: number; body: string }>(response: Promise<T>) => {
  const r = await response;
  if (r.statusCode !== 200) throw new Error(`${r.statusCode}: ${r.body}`);
  return r;
};
const idOf = async (response: ReturnType<typeof call>) =>
  (await ok(response)).json<{ id: string }>().id;
/** The college's day, this many days from today. */
const day = (offset = 0) => todayIn(zone, new Date(Date.now() + offset * DAY));

interface Entry {
  id: string;
  kind: string;
  quantity: string;
  valuePaise: number;
  reason: string | null;
  by: string | null;
  practical: { on: string; dish: string; team: number } | null;
}
const stockOf = async (store: string, ingredientId: string, cookie = keeper) => {
  const item = (await ok(call('GET', `/api/stores/${store}/stock`, cookie)))
    .json<{ items: { ingredientId: string; quantity: string; valuePaise: number }[] }>()
    .items.find((i) => i.ingredientId === ingredientId);
  return { quantity: milli(item?.quantity ?? '0'), valuePaise: item?.valuePaise ?? 0 };
};
const historyOf = async (store: string, ingredientId: string) =>
  (await ok(call('GET', `/api/stores/${store}/stock/${ingredientId}`, keeper))).json<{
    items: Entry[];
  }>().items;
/** Every register entry that names this practical. */
const entriesOf = (sessionId: string) =>
  runWithTenant(a.id, async () =>
    Number(
      (
        await db
          .selectFrom('stock_entries')
          .select(sql<string>`count(*)`.as('n'))
          .where('session_id', '=', sessionId)
          .executeTakeFirstOrThrow()
      ).n,
    ),
  );
const teamOf = (recordId: string) =>
  runWithTenant(
    a.id,
    async () =>
      (
        await db
          .selectFrom('work_records')
          .select('team_no')
          .where('id', '=', recordId)
          .executeTakeFirstOrThrow()
      ).team_no,
  );

/** A new student of the batch; returns their index in `pupils`. */
async function student(): Promise<number> {
  const person = await newPerson(a, 'student');
  await ok(call('POST', `/api/people/${person.id}/batch`, boss, { batchId }));
  pupils.push({ person, cookie: (await signIn(app, a, person)).cookie });
  return pupils.length - 1;
}

/** A practical of the dish, from midnight of its day (today unless said), in the bakery lab unless said. */
const practical = (o: { on?: string; labId?: string } = {}) =>
  idOf(
    call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      labId: o.labId ?? bakeryLab,
      scheduledOn: o.on ?? day(),
      startTime: '00:00',
      items: [{ dishId: dish, teamSize: 40 }],
      bookAnyway: true,
    }),
  );

/** A student's sheet of the dish in a practical, written, and submitted unless said. */
async function sheet(
  who: number,
  sessionId: string,
  team: number | 'alone' | 'ask',
  lines: { ingredientId: string; quantity: number; unit: string }[],
  submit = true,
): Promise<string> {
  const cookie = pupils[who]?.cookie ?? '';
  const id = await idOf(call('POST', '/api/records', cookie, { sessionId, dishId: dish, team }));
  await ok(
    call('PUT', `/api/records/${id}/lines`, cookie, {
      lines: lines.map((l) => ({
        ingredientId: l.ingredientId,
        ingredientName: 'Line',
        quantity: l.quantity,
        unitId: units[l.unit],
        miseEnPlace: null,
      })),
    }),
  );
  await ok(call('PATCH', `/api/records/${id}`, cookie, { method: 'Mix, rest, cook.' }));
  if (submit) await ok(call('POST', `/api/records/${id}/submit`, cookie));
  return id;
}

/** An ingredient of one test's own, kept by the kilogram: 10 kg for ₹500 in each of these stores. */
async function ingredient(name: string, stores: string[] = [bakery]): Promise<string> {
  const id = await idOf(
    call('POST', '/api/catalogue/ingredients', boss, { name, defaultUnitId: units.kg }),
  );
  for (const store of stores)
    await ok(
      call('POST', `/api/stores/${store}/receipts`, keeper, {
        receivedOn: day(),
        lines: [{ ingredientId: id, quantity: 10, unitId: units.kg, pricePaise: 50_000 }],
      }),
    );
  return id;
}

/** A store of its own with a lab that draws from it, kept by the Stores Manager. */
async function storeWithLab(name: string): Promise<{ store: string; lab: string }> {
  const store = await idOf(call('POST', '/api/stores', boss, { name: `${name} store` }));
  await ok(call('PUT', `/api/stores/${store}/managers`, boss, { userIds: [keeperId] }));
  const lab = await idOf(call('POST', '/api/labs', boss, { name: `${name} lab` }));
  await ok(call('PUT', `/api/labs/${lab}/store`, boss, { storeId: store }));
  return { store, lab };
}

beforeAll(async () => {
  app = await startApp();
  a = await newCollege(zone);
  const [principal, professor, storesManager] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'stores_manager'),
  ]);
  keeperId = storesManager.id;
  [boss, teacher, keeper] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, professor),
    strongSession(app, a, storesManager),
  ]);
  units = Object.fromEntries(
    (await call('GET', '/api/catalogue/units', boss))
      .json<{ id: string; code: string }[]>()
      .map((u) => [u.code, u.id]),
  );
  const flour = await idOf(
    call('POST', '/api/catalogue/ingredients', boss, { name: 'Flour', defaultUnitId: units.kg }),
  );
  dish = await idOf(
    call('POST', '/api/catalogue/dishes', boss, {
      code: 'PRT',
      name: 'Paratha',
      basePax: 4,
      lines: [{ ingredientId: flour, quantity: 500, unitId: units.g }],
    }),
  );
  const programmeId = await idOf(
    call('POST', '/api/academic/programmes', boss, {
      name: 'Rules programme',
      code: 'RUL',
      durationSemesters: 6,
    }),
  );
  batchId = await idOf(
    call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: 'Rules batch',
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await ok(
    call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: professor.id }),
  );
  await ok(call('PUT', '/api/settings/stores', boss, { enabled: true }));
  main =
    (await ok(call('GET', '/api/stores', boss)))
      .json<{ stores: { id: string; isDefault: boolean }[] }>()
      .stores.find((s) => s.isDefault)?.id ?? '';
  await ok(call('PUT', `/api/stores/${main}/managers`, boss, { userIds: [keeperId] }));
  ({ store: bakery, lab: bakeryLab } = await storeWithLab('Bakery'));
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('Audit G1: what the practicals used, when something changes after the fact', () => {
  it('takes nothing twice when a sheet comes after a count of the shelf (A7)', async () => {
    const ghee = await ingredient('Cooking ghee');
    const today = await practical();
    // The food has left the store; the shelf is counted before the sheet is in: 9.5 kg.
    await ok(
      call('POST', `/api/stores/${bakery}/adjustments`, keeper, {
        kind: 'count',
        ingredientId: ghee,
        quantity: 9.5,
        unitId: units.kg,
      }),
    );
    expect(await stockOf(bakery, ghee)).toEqual({ quantity: 9_500_000n, valuePaise: 47_500 });
    await sheet(await student(), today, 'alone', [
      { ingredientId: ghee, quantity: 500, unit: 'g' },
    ]);
    // What the practical used is recorded, and the count, which already took it in, gives it back.
    expect(await stockOf(bakery, ghee)).toEqual({ quantity: 9_500_000n, valuePaise: 47_500 });
    const history = await historyOf(bakery, ghee);
    const used = history.filter((e) => e.kind === 'used');
    const share = history.filter((e) => e.kind === 'count' && e.practical !== null);
    expect(used).toEqual([
      expect.objectContaining({ quantity: '-500.000', valuePaise: -2500, by: null }),
    ]);
    expect(share).toEqual([
      expect.objectContaining({
        quantity: '500.000',
        valuePaise: 2500,
        by: null,
        reason: expect.stringContaining('count') as unknown,
        practical: expect.objectContaining({ dish: 'Paratha' }) as unknown,
      }),
    ]);
    // It follows the sheets, as the usage does: not undone by hand.
    const undo = await call(
      'POST',
      `/api/stores/${bakery}/entries/${share[0]?.id}/correct`,
      keeper,
      {
        reason: 'Try',
      },
    );
    expect(undo.statusCode).toBe(400);
    // A practical that starts after the count takes what it used.
    const later = await practical({ on: day(1) });
    await sheet(await student(), later, 'alone', [
      { ingredientId: ghee, quantity: 300, unit: 'g' },
    ]);
    expect((await stockOf(bakery, ghee)).quantity).toBe(9_200_000n);
  });

  it('gives back what a cancelled practical took, and keeps its sheets as they were (A15)', async () => {
    const jaggery = await ingredient('Jaggery');
    const p = await practical({ on: day(1) });
    const [one, two] = [await student(), await student()];
    await sheet(one, p, 'alone', [{ ingredientId: jaggery, quantity: 400, unit: 'g' }]);
    const draft = await sheet(
      two,
      p,
      'alone',
      [{ ingredientId: jaggery, quantity: 100, unit: 'g' }],
      false,
    );
    expect((await stockOf(bakery, jaggery)).quantity).toBe(9_600_000n);
    await ok(call('POST', `/api/sessions/${p}/cancel`, boss));
    expect(await stockOf(bakery, jaggery)).toEqual({ quantity: 10_000_000n, valuePaise: 50_000 });
    // Its sheets stay as they were: read, never changed or submitted.
    const cookie = pupils[two]?.cookie ?? '';
    expect(
      (await ok(call('GET', `/api/records/${draft}`, cookie))).json<{ canEdit: boolean }>().canEdit,
    ).toBe(false);
    const patch = await call('PATCH', `/api/records/${draft}`, cookie, { method: 'More.' });
    expect(patch.statusCode).toBe(409);
    expect(patch.json<{ error: string }>().error).toBe('locked');
    expect((await call('POST', `/api/records/${draft}/submit`, cookie)).statusCode).toBe(409);
    // Nor is a photo added to it.
    const photo = await call('POST', `/api/records/${draft}/photos`, cookie, { byteSize: 1000 });
    expect(photo.statusCode).toBe(409);
    expect((await stockOf(bakery, jaggery)).quantity).toBe(10_000_000n);
  });

  it('keeps what a practical took when it is cancelled after it started: the food was cooked (review of A15)', async () => {
    const palm = await ingredient('Palm jaggery');
    // Today from midnight: under way.
    const p = await practical();
    const lines = [{ ingredientId: palm, quantity: 300, unit: 'g' }];
    const id = await sheet(await student(), p, 'alone', lines);
    expect((await stockOf(bakery, palm)).quantity).toBe(9_700_000n);
    await ok(call('POST', `/api/sessions/${p}/cancel`, boss));
    expect((await stockOf(bakery, palm)).quantity).toBe(9_700_000n);
    // A recount keeps it too.
    const dry = await runWithTenant(a.id, () => recountStores(db));
    expect(dry.changes.filter((c) => c.ingredient === 'Palm jaggery')).toEqual([]);
    // Nor is its sheet sent back, which its student could not correct.
    const back = await call('POST', `/api/records/${id}/return`, teacher, { note: 'Check it.' });
    expect(back.statusCode).toBe(409);
    expect((await stockOf(bakery, palm)).quantity).toBe(9_700_000n);
  });

  it('keeps the day the stores were first on when they are switched off and on, and counts what came meanwhile (A16)', async () => {
    const salt = await ingredient('Rock salt');
    const yesterday = day(-1);
    const countedFrom = () =>
      runWithTenant(a.id, async () =>
        JSON.parse(
          (
            await db
              .selectFrom('tenant_settings')
              .select(sql<string>`value::text`.as('value'))
              .where('key', '=', 'stores.counted_from')
              .executeTakeFirstOrThrow()
          ).value,
        ),
      );
    // As if the stores had been turned on yesterday.
    await runWithTenant(a.id, () =>
      db
        .updateTable('tenant_settings')
        .set({ value: JSON.stringify(yesterday) })
        .where('key', '=', 'stores.counted_from')
        .execute(),
    );
    const p = await practical({ on: yesterday });
    await ok(call('PUT', '/api/settings/stores', boss, { enabled: false }));
    // A sheet submitted while the stores are switched off is still counted.
    await sheet(await student(), p, 'alone', [{ ingredientId: salt, quantity: 200, unit: 'g' }]);
    await ok(call('PUT', '/api/settings/stores', boss, { enabled: true }));
    expect(await countedFrom()).toBe(yesterday);
    expect((await stockOf(bakery, salt)).quantity).toBe(9_800_000n);
    // A late sheet of yesterday's practical, after the switch: counted too.
    await sheet(await student(), p, 'alone', [{ ingredientId: salt, quantity: 300, unit: 'g' }]);
    expect((await stockOf(bakery, salt)).quantity).toBe(9_500_000n);
  });

  it('keeps what an erased student’s team used, and gives its number to no new team (A17)', async () => {
    const butter = await ingredient('White butter');
    const shallot = await ingredient('Shallot');
    const p = await practical();
    const [x, y, z] = [await student(), await student(), await student()];
    // X lists 500 g of butter and Y none: the team took 500 g. Y's shallots by the piece wait.
    await sheet(x, p, 'ask', [{ ingredientId: butter, quantity: 500, unit: 'g' }]);
    await sheet(y, p, 1, [{ ingredientId: shallot, quantity: 2, unit: 'pc' }]);
    // Z cooks alone, team 2: 300 g.
    const alone = await sheet(z, p, 'alone', [{ ingredientId: butter, quantity: 300, unit: 'g' }]);
    expect(await teamOf(alone)).toBe(2);
    expect((await stockOf(bakery, butter)).quantity).toBe(9_200_000n);
    // X and Z are deleted, and erased after their grace.
    for (const who of [x, z]) {
      const id = pupils[who]?.person.id ?? '';
      await ok(call('POST', `/api/people/${id}/delete`, boss, { reason: 'Left the college' }));
      expect(
        await runWithTenant(a.id, () =>
          erasePerson({ db, storage: app.storage }, id, new Date(Date.now() + 16 * DAY)),
        ),
      ).toBe('erased');
    }
    const before = await entriesOf(p);
    // A weight for the shallot counts team 1 again: what it used stays as recorded, nothing new.
    await ok(
      call('PUT', `/api/ingredients/${shallot}/conversions`, keeper, {
        fromDimension: 'count',
        factor: 50,
      }),
    );
    expect(await entriesOf(p)).toBe(before);
    expect((await stockOf(bakery, butter)).quantity).toBe(9_200_000n);
    // A new student cooking alone takes a number no team has used: nothing nets against Z's.
    const fresh = await sheet(await student(), p, 'alone', [
      { ingredientId: butter, quantity: 100, unit: 'g' },
    ]);
    expect([1, 2]).not.toContain(await teamOf(fresh));
    expect((await stockOf(bakery, butter)).quantity).toBe(9_100_000n);
    // Nor does a student join the team whose usage is kept.
    expect(
      (
        await call('POST', '/api/records', pupils[await student()]?.cookie ?? '', {
          sessionId: p,
          dishId: dish,
          team: 1,
        })
      ).statusCode,
    ).toBe(400);
  });

  it('takes every team of a practical moved to another lab from the new lab’s store (A18)', async () => {
    const pastry = await storeWithLab('Pastry');
    const sugar = await ingredient('Castor sugar', [bakery, pastry.store]);
    const p = await practical({ on: day(1) });
    await sheet(await student(), p, 'alone', [{ ingredientId: sugar, quantity: 400, unit: 'g' }]);
    expect((await stockOf(bakery, sugar)).quantity).toBe(9_600_000n);
    // It runs in the pastry lab: the professor corrects the practical.
    await ok(
      call('PATCH', `/api/sessions/${p}`, boss, {
        scheduledOn: day(1),
        startTime: '00:00',
        labId: pastry.lab,
        bookAnyway: true,
      }),
    );
    expect(await stockOf(bakery, sugar)).toEqual({ quantity: 10_000_000n, valuePaise: 50_000 });
    expect((await stockOf(pastry.store, sugar)).quantity).toBe(9_600_000n);
    await sheet(await student(), p, 'alone', [{ ingredientId: sugar, quantity: 300, unit: 'g' }]);
    expect((await stockOf(pastry.store, sugar)).quantity).toBe(9_300_000n);
    expect((await stockOf(bakery, sugar)).quantity).toBe(10_000_000n);
  });

  it('takes back what a sheet used while it is returned for correction (A54)', async () => {
    const cream = await ingredient('Cream');
    const p = await practical({ on: day(1) });
    const who = await student();
    const id = await sheet(who, p, 'alone', [{ ingredientId: cream, quantity: 250, unit: 'g' }]);
    expect((await stockOf(bakery, cream)).quantity).toBe(9_750_000n);
    await ok(call('POST', `/api/records/${id}/return`, teacher, { note: 'Check the cream.' }));
    expect(await stockOf(bakery, cream)).toEqual({ quantity: 10_000_000n, valuePaise: 50_000 });
    await ok(call('POST', `/api/records/${id}/submit`, pupils[who]?.cookie ?? ''));
    expect((await stockOf(bakery, cream)).quantity).toBe(9_750_000n);
  });

  it('takes a returned sheet submitted again from the store it drew from, though the lab has another now', async () => {
    const [first, second] = [await storeWithLab('First'), await storeWithLab('Second')];
    const honey = await ingredient('Honey', [first.store, second.store]);
    const p = await practical({ on: day(1), labId: first.lab });
    const who = await student();
    const id = await sheet(who, p, 'alone', [{ ingredientId: honey, quantity: 100, unit: 'g' }]);
    await ok(call('POST', `/api/records/${id}/return`, teacher, { note: 'Check the honey.' }));
    await runWithTenant(a.id, () =>
      db.updateTable('labs').set({ store_id: second.store }).where('id', '=', first.lab).execute(),
    );
    await ok(call('POST', `/api/records/${id}/submit`, pupils[who]?.cookie ?? ''));
    expect((await stockOf(first.store, honey)).quantity).toBe(9_900_000n);
    expect((await stockOf(second.store, honey)).quantity).toBe(10_000_000n);
  });

  it('takes a returned sheet from the new lab’s store once its practical is moved there (A18)', async () => {
    const [first, second] = [await storeWithLab('Before'), await storeWithLab('After')];
    const ghee = await ingredient('Ghee', [first.store, second.store]);
    const p = await practical({ on: day(1), labId: first.lab });
    const who = await student();
    const id = await sheet(who, p, 'alone', [{ ingredientId: ghee, quantity: 100, unit: 'g' }]);
    await ok(call('POST', `/api/records/${id}/return`, teacher, { note: 'Check the ghee.' }));
    await ok(
      call('PATCH', `/api/sessions/${p}`, boss, {
        scheduledOn: day(1),
        startTime: '00:00',
        labId: second.lab,
        bookAnyway: true,
      }),
    );
    await ok(call('POST', `/api/records/${id}/submit`, pupils[who]?.cookie ?? ''));
    expect((await stockOf(first.store, ghee)).quantity).toBe(10_000_000n);
    expect((await stockOf(second.store, ghee)).quantity).toBe(9_900_000n);
  });

  it('puts no new team of a practical into a store archived meanwhile (A75)', async () => {
    const cake = await storeWithLab('Cake');
    const cocoa = await ingredient('Cocoa', [cake.store, main]);
    const p = await practical({ on: day(1), labId: cake.lab });
    await sheet(await student(), p, 'alone', [{ ingredientId: cocoa, quantity: 100, unit: 'g' }]);
    expect((await stockOf(cake.store, cocoa)).quantity).toBe(9_900_000n);
    await ok(call('PATCH', `/api/stores/${cake.store}`, boss, { archived: true }));
    await sheet(await student(), p, 'alone', [{ ingredientId: cocoa, quantity: 200, unit: 'g' }]);
    expect((await stockOf(main, cocoa)).quantity).toBe(9_800_000n);
    // The archived store is the principal's to look back at: only the first team is in it.
    expect((await stockOf(cake.store, cocoa, boss)).quantity).toBe(9_900_000n);
  });

  it('counts a new weight’s waiting sheets in rounds, newest practicals first, and says how many wait (A74)', async () => {
    const garlic = await ingredient('Garlic pods');
    const [p1, p2] = [await practical({ on: day(1) }), await practical({ on: day(2) })];
    await sheet(await student(), p1, 'alone', [{ ingredientId: garlic, quantity: 4, unit: 'pc' }]);
    await sheet(await student(), p2, 'alone', [{ ingredientId: garlic, quantity: 6, unit: 'pc' }]);
    // Everything fits in one round: counted at once, as before.
    expect(
      (
        await ok(
          call('PUT', `/api/ingredients/${garlic}/conversions`, keeper, {
            fromDimension: 'count',
            factor: 5,
          }),
        )
      ).json(),
    ).toEqual({ counted: 2, left: 0 });
    expect((await stockOf(bakery, garlic)).quantity).toBe(9_950_000n);
    // A new weight, counted one practical's day at a time: the newest first, the rest said and kept.
    await runWithTenant(a.id, () =>
      db
        .updateTable('ingredient_conversions')
        .set({ factor: '10.000000', pending_before: 'infinity' })
        .where('ingredient_id', '=', garlic)
        .execute(),
    );
    expect(await runWithTenant(a.id, () => usage.countWaiting(db, garlic, 'count', 1))).toEqual({
      counted: 1,
      left: 1,
    });
    // 6 pieces of 10 g on the newest day, 4 of 5 g still on the older one.
    expect((await stockOf(bakery, garlic)).quantity).toBe(9_920_000n);
    const listed = (await ok(call('GET', `/api/stores/${bakery}/uncounted`, keeper))).json<{
      items: { ingredientId: string | null; counting: boolean; sheets: number }[];
    }>().items;
    expect(listed).toContainEqual(
      expect.objectContaining({ ingredientId: garlic, counting: true, sheets: 1 }),
    );
    expect(await runWithTenant(a.id, () => usage.countWaiting(db, garlic, 'count', 1))).toEqual({
      counted: 1,
      left: 0,
    });
    expect((await stockOf(bakery, garlic)).quantity).toBe(9_900_000n);
    expect(
      (await ok(call('GET', `/api/stores/${bakery}/uncounted`, keeper)))
        .json<{ items: { ingredientId: string | null }[] }>()
        .items.filter((w) => w.ingredientId === garlic),
    ).toEqual([]);
  });

  it('reads an ingredient’s unit kind only once it is held, so a change of kind at the same moment is never mixed in (A76)', async () => {
    const yeast = await idOf(
      call('POST', '/api/catalogue/ingredients', boss, { name: 'Yeast', defaultUnitId: units.kg }),
    );
    const p = await practical();
    const who = await student();
    const id = await sheet(
      who,
      p,
      'alone',
      [{ ingredientId: yeast, quantity: 500, unit: 'g' }],
      false,
    );
    // The catalogue changes yeast to be kept by the piece, holding it as it does, while the sheet
    // is submitted: the stores wait for it and then see pieces, so the grams wait for a weight.
    const held = Promise.withResolvers<void>();
    const locked = Promise.withResolvers<void>();
    const changing = runWithTenant(a.id, () =>
      db.transaction().execute(async (trx) => {
        await trx
          .selectFrom('ingredients')
          .select('id')
          .where('id', '=', yeast)
          .forUpdate()
          .execute();
        locked.resolve();
        await held.promise;
        await trx
          .updateTable('ingredients')
          .set({ default_unit_id: units.pc })
          .where('id', '=', yeast)
          .execute();
      }),
    );
    await locked.promise;
    const submitting = call('POST', `/api/records/${id}/submit`, pupils[who]?.cookie ?? '');
    await new Promise((done) => setTimeout(done, 1500));
    held.resolve();
    await changing;
    expect((await submitting).statusCode).toBe(200);
    const recorded = await runWithTenant(a.id, () =>
      db
        .selectFrom('stock_entries')
        .select(sql<string>`quantity::text`.as('quantity'))
        .where('ingredient_id', '=', yeast)
        .execute(),
    );
    expect(recorded).toEqual([]);
  });
});
