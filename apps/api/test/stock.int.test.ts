// Phase 21c, a store's register (Kishan, 21 Dec 2026), through the API: deliveries with what was
// paid, wastage and counts at the weighted average, corrections, and who may do what.
import { randomUUID } from 'node:crypto';
import { runWithTenant, sql } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
let b: College;
let boss: string;
let keeper: Person;
let keeperCookie: string;
let otherKeeper: string;
let pupil: string;
let foreignBoss: string;
let main = '';
let bakery = '';
let units: Record<string, string> = {};
let atta = '';
let oil = '';
let eggs = '';
let offAnswer = 0;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';
const call = (method: Method, url: string, cookie: string, payload?: object, college = a) =>
  app.inject(college.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const today = () => new Date().toISOString().slice(0, 10);
interface Item {
  ingredientId: string;
  name: string;
  dimension: string;
  quantity: string;
  valuePaise: number;
  recorded: boolean;
}
const stock = async (storeId: string, cookie = boss) =>
  (await call('GET', `/api/stores/${storeId}/stock`, cookie)).json<{ items: Item[] }>().items;
const itemOf = async (storeId: string, ingredientId: string) =>
  (await stock(storeId)).find((i) => i.ingredientId === ingredientId);
const receive = (storeId: string, lines: object[], cookie = keeperCookie, extra: object = {}) =>
  call('POST', `/api/stores/${storeId}/receipts`, cookie, { receivedOn: today(), lines, ...extra });
const adjust = (storeId: string, body: object, cookie = keeperCookie) =>
  call('POST', `/api/stores/${storeId}/adjustments`, cookie, body);

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  const [principal, other, student, foreignPrincipal] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'stores_manager'),
    newPerson(a, 'student'),
    newPerson(b, 'principal'),
  ]);
  keeper = await newPerson(a, 'stores_manager');
  [boss, keeperCookie, otherKeeper, foreignBoss] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, keeper),
    strongSession(app, a, other),
    strongSession(app, b, foreignPrincipal),
  ]);
  pupil = (await signIn(app, a, student)).cookie;
  const unitList = (await call('GET', '/api/catalogue/units', boss)).json<
    { id: string; code: string }[]
  >();
  units = Object.fromEntries(unitList.map((u) => [u.code, u.id]));
  const ingredient = async (name: string, unit: string) =>
    (
      await call('POST', '/api/catalogue/ingredients', boss, { name, defaultUnitId: units[unit] })
    ).json<{ id: string }>().id;
  [atta, oil, eggs] = await Promise.all([
    ingredient('Atta', 'kg'),
    ingredient('Sunflower oil', 'l'),
    ingredient('Eggs', 'pc'),
  ]);
  // Stores off: nothing to read or record yet (checked in the first test).
  offAnswer = (await call('GET', `/api/stores/${atta}/stock`, boss)).statusCode;
  await call('PUT', '/api/settings/stores', boss, { enabled: true });
  main =
    (await call('GET', '/api/stores', boss)).json<{ stores: { id: string }[] }>().stores[0]?.id ??
    '';
  bakery = (await call('POST', '/api/stores', boss, { name: 'Bakery store' })).json<{
    id: string;
  }>().id;
  await call('PUT', `/api/stores/${main}/managers`, boss, { userIds: [keeper.id] });
  await call('PUT', `/api/stores/${bakery}/managers`, boss, { userIds: [other.id] });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('Phase 21c: a store’s register', () => {
  it('records a delivery in the units on the bill, valued at what was paid', async () => {
    expect(offAnswer).toBe(409);
    const made = await receive(
      main,
      [
        { ingredientId: atta, quantity: 1, unitId: units.kg, pricePaise: 5000 },
        { ingredientId: oil, quantity: 500, unitId: units.ml, pricePaise: 9000 },
        { ingredientId: eggs, quantity: 2, unitId: units.dozen, pricePaise: 16_800 },
      ],
      keeperCookie,
      { supplier: 'Belagavi Traders', billNo: 'BT-1042' },
    );
    expect(made.statusCode).toBe(200);
    expect(await itemOf(main, atta)).toMatchObject({
      quantity: '1000.000',
      valuePaise: 5000,
      dimension: 'mass',
    });
    expect(await itemOf(main, oil)).toMatchObject({ quantity: '500.000', valuePaise: 9000 });
    expect(await itemOf(main, eggs)).toMatchObject({ quantity: '24.000', valuePaise: 16_800 });
    // Its history keeps the bill and what was typed.
    const history = (await call('GET', `/api/stores/${main}/stock/${atta}`, boss)).json<{
      items: { kind: string; enteredQuantity: string; enteredUnit: string; bill: object }[];
    }>().items;
    expect(history[0]).toMatchObject({
      kind: 'received',
      enteredQuantity: '1.000',
      enteredUnit: 'kg',
      bill: { supplier: 'Belagavi Traders', billNo: 'BT-1042', receivedOn: today() },
    });
    // Another store is untouched.
    expect((await itemOf(bakery, atta))?.recorded).toBe(false);
  });

  it('refuses a unit of another kind, a future delivery and a delivery to a store not theirs', async () => {
    const wrong = await receive(main, [
      { ingredientId: atta, quantity: 2, unitId: units.pc, pricePaise: 100 },
    ]);
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<{ issues: { path: string; message: string }[] }>().issues[0]).toEqual({
      path: 'lines.0.unitId',
      message: 'Atta is kept by weight (g or kg): use one of those units.',
    });
    const future = await call('POST', `/api/stores/${main}/receipts`, keeperCookie, {
      receivedOn: '2999-01-01',
      lines: [{ ingredientId: atta, quantity: 1, unitId: units.kg, pricePaise: 100 }],
    });
    expect(future.statusCode).toBe(400);
    const line = [{ ingredientId: atta, quantity: 1, unitId: units.kg, pricePaise: 100 }];
    expect((await receive(main, line, otherKeeper)).statusCode).toBe(403);
    expect((await receive(main, line, pupil)).statusCode).toBe(403);
    expect((await call('GET', `/api/stores/${main}/stock`, pupil)).statusCode).toBe(403);
    // Another college, on its own host, does not find this college's store.
    await call('PUT', '/api/settings/stores', foreignBoss, { enabled: true }, b);
    expect(
      (
        await call(
          'POST',
          `/api/stores/${main}/receipts`,
          foreignBoss,
          { receivedOn: today(), lines: line },
          b,
        )
      ).statusCode,
    ).toBe(404);
    // Nothing was recorded by any of them.
    expect((await itemOf(main, atta))?.quantity).toBe('1000.000');
  });

  it('values wastage and counts at the weighted average, to the paisa', async () => {
    // Kishan's example: a second delivery at a higher price; 3 kg for ₹162.
    await receive(main, [
      { ingredientId: atta, quantity: 2, unitId: units.kg, pricePaise: 11_200 },
    ]);
    expect(await itemOf(main, atta)).toMatchObject({ quantity: '3000.000', valuePaise: 16_200 });
    const spoiled = await adjust(main, {
      kind: 'wastage',
      ingredientId: atta,
      quantity: 1,
      unitId: units.kg,
      reason: 'Damp, weevils',
    });
    expect(spoiled.json()).toMatchObject({ quantity: '2000.000', valuePaise: 10_800 });
    // The shelf has 1.9 kg: 100 g missing, at the same average of ₹54 a kilo.
    const counted = await adjust(main, {
      kind: 'count',
      ingredientId: atta,
      quantity: 1900,
      unitId: units.g,
    });
    expect(counted.json()).toMatchObject({ quantity: '1900.000', valuePaise: 10_260 });
    // Empty: the value goes with the last gram.
    const none = await adjust(main, {
      kind: 'count',
      ingredientId: atta,
      quantity: 0,
      unitId: units.kg,
    });
    expect(none.json()).toMatchObject({ quantity: '0.000', valuePaise: 0 });
    // Wastage needs a reason.
    expect(
      (await adjust(main, { kind: 'wastage', ingredientId: oil, quantity: 1, unitId: units.ml }))
        .statusCode,
    ).toBe(400);
  });

  it('undoes a mistaken entry once, with a reason, and never a correction', async () => {
    const before = await itemOf(main, oil);
    await receive(main, [{ ingredientId: oil, quantity: 5, unitId: units.l, pricePaise: 90_000 }]);
    const history = (await call('GET', `/api/stores/${main}/stock/${oil}`, boss)).json<{
      items: { id: string; kind: string; corrected: boolean }[];
    }>().items;
    const mistake = history[0]?.id ?? '';
    const correct = (entryId: string) =>
      call('POST', `/api/stores/${main}/entries/${entryId}/correct`, keeperCookie, {
        reason: 'Typed 5 l, it was 500 ml',
      });
    const undone = await correct(mistake);
    expect(undone.statusCode).toBe(200);
    expect(await itemOf(main, oil)).toMatchObject({
      quantity: before?.quantity,
      valuePaise: before?.valuePaise,
    });
    expect((await correct(mistake)).statusCode).toBe(409);
    expect((await correct(undone.json<{ entryId: string }>().entryId)).statusCode).toBe(400);
    const after = (await call('GET', `/api/stores/${main}/stock/${oil}`, boss)).json<{
      items: { id: string; kind: string; corrected: boolean }[];
    }>().items;
    expect(after.find((e) => e.id === mistake)?.corrected).toBe(true);
    expect(after[0]?.kind).toBe('correction');
  });

  it('keeps every entry: the app can neither change nor remove one', async () => {
    const changed = runWithTenant(a.id, () =>
      sql`update stock_entries set quantity = 0 where store_id = ${main}`.execute(db),
    );
    await expect(changed).rejects.toThrow(/permission denied/);
    const removed = runWithTenant(a.id, () =>
      sql`delete from stock_entries where store_id = ${main}`.execute(db),
    );
    await expect(removed).rejects.toThrow(/permission denied/);
  });

  it('adds up when two changes come at the same moment', async () => {
    await receive(main, [
      { ingredientId: eggs, quantity: 30, unitId: units.pc, pricePaise: 21_000 },
    ]);
    const start = await itemOf(main, eggs);
    const both = await Promise.all(
      [1, 2, 3].map(() =>
        adjust(main, {
          kind: 'wastage',
          ingredientId: eggs,
          quantity: 3,
          unitId: units.pc,
          reason: 'Cracked',
        }),
      ),
    );
    expect(both.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    const end = await itemOf(main, eggs);
    expect(Number(end?.quantity)).toBe(Number(start?.quantity) - 9);
    // The value went out at one average throughout: 9 of 54 eggs worth ₹378 is ₹63.
    expect((start?.valuePaise ?? 0) - (end?.valuePaise ?? 0)).toBe(6300);
  });

  it('refuses changes to an archived store, and shows it to the principal only', async () => {
    await call('PATCH', `/api/stores/${bakery}`, boss, { archived: true });
    const line = [{ ingredientId: atta, quantity: 1, unitId: units.kg, pricePaise: 100 }];
    expect((await receive(bakery, line, boss)).statusCode).toBe(409);
    expect((await call('GET', `/api/stores/${bakery}/stock`, boss)).statusCode).toBe(200);
    expect((await call('GET', `/api/stores/${bakery}/stock`, otherKeeper)).statusCode).toBe(404);
  });

  it('undoes a delivery only while nothing has gone out since, so the value stays right (review)', async () => {
    const ghee = (
      await call('POST', '/api/catalogue/ingredients', boss, {
        name: 'Ghee',
        defaultUnitId: units.l,
      })
    ).json<{ id: string }>().id;
    await receive(main, [{ ingredientId: ghee, quantity: 2, unitId: units.l, pricePaise: 100_00 }]);
    await receive(main, [{ ingredientId: ghee, quantity: 1, unitId: units.l, pricePaise: 900_00 }]);
    const typo = (await call('GET', `/api/stores/${main}/stock/${ghee}`, boss)).json<{
      items: { id: string }[];
    }>().items[0]?.id;
    await adjust(main, {
      kind: 'wastage',
      ingredientId: ghee,
      quantity: 1,
      unitId: units.l,
      reason: 'Spilt',
    });
    const undo = await call('POST', `/api/stores/${main}/entries/${typo}/correct`, keeperCookie, {
      reason: 'Typed ₹900, it was ₹90',
    });
    expect(undo.statusCode).toBe(409);
    expect(undo.json<{ error: string }>().error).toBe('moved_since');
    // The value is never below zero: a count puts it right instead.
    const item = await itemOf(main, ghee);
    expect(item?.valuePaise).toBeGreaterThan(0);
  });

  it('keeps an ingredient’s unit kind once a store has stock of it (review)', async () => {
    const change = (body: object) =>
      call('PATCH', `/api/catalogue/ingredients/${atta}`, boss, { name: 'Atta', ...body });
    const refused = await change({ defaultUnitId: units.pc });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ error: string }>().error).toBe('in_stock');
    expect((await change({ kind: 'material' })).statusCode).toBe(409);
    // The same kind is fine: grams instead of kilograms.
    expect((await change({ defaultUnitId: units.g })).statusCode).toBe(200);
    expect((await itemOf(main, atta))?.dimension).toBe('mass');
  });
});

/** A new ingredient kept by the kilogram. */
const fresh = async (name: string) =>
  (
    await call('POST', '/api/catalogue/ingredients', boss, {
      name: `${name} ${Date.now() % 1_000_000}`,
      defaultUnitId: units.kg,
    })
  ).json<{ id: string }>().id;

describe('Audit A5: what stock is worth', () => {
  it('asks what stock found by a first count is worth, instead of valuing it at nothing', async () => {
    const rice = await fresh('Sona masuri');
    const count = (body: object) =>
      adjust(main, { kind: 'count', ingredientId: rice, quantity: 20, unitId: units.kg, ...body });
    const asked = await count({});
    expect(asked.statusCode).toBe(400);
    expect(asked.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe('worthPaise');
    expect((await count({ worthPaise: 80_000 })).statusCode).toBe(200);
    expect(await itemOf(main, rice)).toMatchObject({ quantity: '20000.000', valuePaise: 80_000 });
    // 20 kg more at ₹40 a kg: ₹1,600 for 40 kg, not ₹800.
    await receive(main, [
      { ingredientId: rice, quantity: 20, unitId: units.kg, pricePaise: 80_000 },
    ]);
    expect(await itemOf(main, rice)).toMatchObject({ quantity: '40000.000', valuePaise: 160_000 });
    // A count may set the worth again, at the keeper's word.
    expect((await count({ quantity: 40, worthPaise: 150_000 })).statusCode).toBe(200);
    expect(await itemOf(main, rice)).toMatchObject({ quantity: '40000.000', valuePaise: 150_000 });
  });

  it('values a delivery that comes after the stock went below nothing at its own price', async () => {
    const dal = await fresh('Toor dal');
    // 1 kg at ₹60, then 3 kg wasted: 2 kg below nothing, worth −₹120.
    await receive(main, [{ ingredientId: dal, quantity: 1, unitId: units.kg, pricePaise: 6000 }]);
    await adjust(main, {
      kind: 'wastage',
      ingredientId: dal,
      quantity: 3,
      unitId: units.kg,
      reason: 'Spilt',
    });
    expect(await itemOf(main, dal)).toMatchObject({ quantity: '-2000.000', valuePaise: -12_000 });
    // 2.5 kg arrive at ₹40 a kg: 0.5 kg left, worth ₹20, never less than nothing.
    await receive(main, [
      { ingredientId: dal, quantity: 2.5, unitId: units.kg, pricePaise: 10_000 },
    ]);
    expect(await itemOf(main, dal)).toMatchObject({ quantity: '500.000', valuePaise: 2000 });
  });
});

describe('Audit A6: Save pressed again after a lost answer', () => {
  it('records a delivery and wastage once for one sheet, however often it is sent', async () => {
    const ghee = await fresh('Ghee');
    const sheet = randomUUID();
    const bill = [{ ingredientId: ghee, quantity: 2, unitId: units.kg, pricePaise: 120_000 }];
    const first = await receive(main, bill, keeperCookie, { clientId: sheet });
    const again = await receive(main, bill, keeperCookie, { clientId: sheet });
    expect(first.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(await itemOf(main, ghee)).toMatchObject({ quantity: '2000.000', valuePaise: 120_000 });
    // Another sheet is another delivery.
    await receive(main, bill, keeperCookie, { clientId: randomUUID() });
    expect((await itemOf(main, ghee))?.quantity).toBe('4000.000');
    const waste = {
      kind: 'wastage',
      ingredientId: ghee,
      quantity: 500,
      unitId: units.g,
      reason: 'Burnt',
      clientId: randomUUID(),
    };
    await adjust(main, waste);
    await adjust(main, waste);
    expect((await itemOf(main, ghee))?.quantity).toBe('3500.000');
    // The same sheet sent again with other values: refused, and the first stands (review).
    const changed = await receive(
      main,
      [{ ingredientId: ghee, quantity: 3, unitId: units.kg, pricePaise: 120_000 }],
      keeperCookie,
      { clientId: sheet },
    );
    expect(changed.statusCode).toBe(409);
    expect(changed.json<{ error: string }>().error).toBe('already_saved');
    expect((await adjust(main, { ...waste, quantity: 600 })).statusCode).toBe(409);
    expect((await itemOf(main, ghee))?.quantity).toBe('3500.000');
    // A quantity typed with more than three decimals is sent again as it was: still one entry.
    const fine = {
      kind: 'wastage',
      ingredientId: ghee,
      quantity: 0.0625,
      unitId: units.kg,
      reason: 'Sampled',
      clientId: randomUUID(),
    };
    expect((await adjust(main, fine)).statusCode).toBe(200);
    expect((await adjust(main, fine)).statusCode).toBe(200);
    // Kept to three decimals of the unit typed, as every entry is: 0.063 kg.
    expect((await itemOf(main, ghee))?.quantity).toBe('3437.000');
    // A bill sent again with another date or supplier: refused too.
    expect(
      (
        await receive(
          main,
          [{ ingredientId: ghee, quantity: 2, unitId: units.kg, pricePaise: 120_000 }],
          keeperCookie,
          {
            clientId: sheet,
            supplier: 'Another shop',
          },
        )
      ).statusCode,
    ).toBe(409);
    // Nothing on the shelf is worth nothing.
    const empty = await adjust(main, {
      kind: 'count',
      ingredientId: ghee,
      quantity: 0,
      unitId: units.kg,
      worthPaise: 500,
    });
    expect(empty.statusCode).toBe(400);
  });
});

describe('Audit A72: an ingredient’s whole history', () => {
  it('says when there is more than a page holds, and gives the older entries after it', async () => {
    const dal = await fresh('Moong dal');
    for (const pricePaise of [10_000, 11_000, 12_000])
      await receive(main, [{ ingredientId: dal, quantity: 1, unitId: units.kg, pricePaise }]);
    const page = async (query: string) =>
      (await call('GET', `/api/stores/${main}/stock/${dal}?${query}`, boss)).json<{
        items: { id: string; pricePaise: number }[];
        more: boolean;
      }>();
    const first = await page('limit=2');
    expect(first.items.map((e) => e.pricePaise)).toEqual([12_000, 11_000]);
    expect(first.more).toBe(true);
    const rest = await page(`limit=2&before=${first.items.at(-1)?.id}`);
    expect(rest).toEqual({ items: [expect.objectContaining({ pricePaise: 10_000 })], more: false });
  });
});
