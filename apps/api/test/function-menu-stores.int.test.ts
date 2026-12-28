// Phase 24, a function's menu from the Catalogue and its part of the stores (Kishan, 24 Dec
// 2026), through the API: lines that are dishes with a course and their own guests, what they
// need against what a store has, what a store gives out for a function and takes back, and what
// that makes the function cost.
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
let stores: Person;
let boss: string;
let keeper: string;
let otherKeeper: string;
let pupil: string;
let foreignBoss: string;
let fid: string;
let main: string;
let rice: string;
let salt: string;
let riceDish: string;
let foreignDish: string;
let mainCourse: string;
let dessert: string;
let units: Record<string, string>;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';
const call = (method: Method, url: string, cookie: string, payload?: object, college = a) =>
  app.inject(college.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const day = (plus = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(Date.now() + plus * 86_400_000),
  );
const lunch = {
  nature: 'Lunch',
  partyName: 'Synthetic Traders',
  billTo: null,
  bookedBy: null,
  partyMobile: '9876543210',
  idCopyCollected: false,
  paymentMode: null,
  pricePaise: 35_000,
  heldOn: day(2),
  startTime: '12:30',
  endTime: '14:00',
  bookedOn: null,
  labId: null,
  venue: 'Basic Training Restaurant',
  seating: null,
  paxMin: null,
  paxMax: 20,
  service: null,
  vips: null,
  specialArrangements: null,
  entranceExit: null,
  visitorBook: null,
  flowers: null,
  otherArrangements: null,
  note: null,
  menu: [] as object[],
};
interface Line {
  name: string;
  dishId: string | null;
  courseId: string | null;
  course: string | null;
  pax: number | null;
}
interface Page {
  updatedAt: string;
  status: string;
  menu: string[];
  menuLines: Line[];
  issuedPaise: number | null;
  needs: { lines: { name: string; need: string; quantity: string }[]; costPaise: number } | null;
}
const page = async () => (await call('GET', `/api/functions/${fid}`, boss)).json<Page>();
const save = async (changes: object) =>
  call('PUT', `/api/functions/${fid}`, boss, {
    ...lunch,
    ...changes,
    updatedAt: (await page()).updatedAt,
  });
const permit = async () => {
  await call('POST', `/api/functions/${fid}/send`, boss);
  return call('POST', `/api/functions/${fid}/decide`, boss, {
    decision: 'permit',
    updatedAt: (await page()).updatedAt,
  });
};
interface StoreLine {
  name: string;
  need: string | null;
  inStock: string | null;
  out: string;
  short: boolean;
}
const coming = async (cookie = keeper) =>
  (await call('GET', `/api/stores/functions?store=${main}`, cookie)).json<{
    functions: { id: string; open: boolean; menu: string[]; lines: StoreLine[] }[];
  }>().functions;
const issue = (kind: 'issued' | 'returned', lines: object[], cookie = keeper, id = fid) =>
  call('POST', `/api/stores/${main}/issues`, cookie, { functionId: id, kind, lines });
const stock = async (ingredientId: string) =>
  (await call('GET', `/api/stores/${main}/stock`, boss))
    .json<{ items: { ingredientId: string; quantity: string; valuePaise: number }[] }>()
    .items.find((r) => r.ingredientId === ingredientId);
const told = (person: Person) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('notifications')
      .select(['title', 'body', 'link'])
      .where('user_id', '=', person.id)
      .orderBy('id')
      .execute(),
  );

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  const [principal, other, student, foreign] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'stores_manager'),
    newPerson(a, 'student'),
    newPerson(b, 'principal'),
  ]);
  stores = await newPerson(a, 'stores_manager');
  [boss, keeper, otherKeeper, foreignBoss] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, stores),
    strongSession(app, a, other),
    strongSession(app, b, foreign),
  ]);
  pupil = (await signIn(app, a, student)).cookie;
  await call('PUT', '/api/settings/functions', boss, { enabled: true });
  await call('PUT', '/api/settings/functions', foreignBoss, { enabled: true }, b);
  await call('PUT', '/api/settings/stores', boss, { enabled: true });
  main =
    (await call('GET', '/api/stores', boss)).json<{ stores: { id: string }[] }>().stores[0]?.id ??
    '';
  await call('PUT', `/api/stores/${main}/managers`, boss, { userIds: [stores.id] });
  units = Object.fromEntries(
    (await call('GET', '/api/catalogue/units', boss))
      .json<{ id: string; code: string }[]>()
      .map((u) => [u.code, u.id]),
  );
  const courses = (await call('GET', '/api/catalogue/courses', boss)).json<
    { id: string; key: string | null }[]
  >();
  mainCourse = courses.find((c) => c.key === 'rice')?.id ?? '';
  dessert = courses.find((c) => c.key === 'dessert')?.id ?? '';
  // Jeera Rice: 500 g of rice and 10 g of salt for 10.
  await runWithTenant(a.id, async () => {
    const add = async (name: string, unit: string) =>
      (
        await db
          .insertInto('ingredients')
          .values({ name, normalized_name: name.toLowerCase(), default_unit_id: units[unit] ?? '' })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    rice = await add('Rice', 'kg');
    salt = await add('Salt', 'kg');
    riceDish = (
      await db
        .insertInto('dishes')
        .values({ code: 'FM-01', name: 'Jeera Rice', base_pax: 10, course_id: mainCourse })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    await db
      .insertInto('dish_ingredients')
      .values([
        {
          dish_id: riceDish,
          ingredient_id: rice,
          quantity: '500',
          unit_id: units.g ?? '',
          position: 0,
        },
        {
          dish_id: riceDish,
          ingredient_id: salt,
          quantity: '10',
          unit_id: units.g ?? '',
          position: 1,
        },
      ])
      .execute();
  });
  foreignDish = await runWithTenant(
    b.id,
    async () =>
      (
        await db
          .insertInto('dishes')
          .values({ code: 'XX-01', name: 'Their dish', base_pax: 10 })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id,
  );
  fid = (await call('POST', '/api/functions', boss, lunch)).json<{ id: string }>().id;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('Phase 24: a banquet order’s menu from the Catalogue', () => {
  it('keeps a chosen dish, its course and its guests, and reads the menu course by course', async () => {
    expect(mainCourse).not.toBe('');
    expect(dessert).not.toBe('');
    const saved = await save({
      menu: [
        // Written first, served last: the order is the courses'.
        { name: 'Fruit platter', courseId: dessert },
        // The name is the Catalogue's, whatever was sent.
        { name: 'rice', dishId: riceDish, pax: 10 },
        'Welcome drink',
      ],
    });
    expect(saved.statusCode).toBe(200);
    const seen = await page();
    expect(seen.menuLines).toEqual([
      // A dish with no course said takes its own.
      {
        name: 'Jeera Rice',
        dishId: riceDish,
        courseId: mainCourse,
        course: expect.any(String),
        pax: 10,
      },
      {
        name: 'Fruit platter',
        dishId: null,
        courseId: dessert,
        course: expect.any(String),
        pax: null,
      },
      { name: 'Welcome drink', dishId: null, courseId: null, course: null, pax: null },
    ]);
    expect(seen.menu).toEqual(['Jeera Rice', 'Fruit platter', 'Welcome drink']);
    // Cooked for 10 of the 20: 500 g of rice, not 1 kg.
    expect(seen.needs?.lines).toEqual([
      expect.objectContaining({ name: 'Rice', need: '500 g', quantity: '500.000' }),
      expect.objectContaining({ name: 'Salt', need: '10 g' }),
    ]);
  });

  it('refuses a dish or a course of another college, and a line typed still finds its dish', async () => {
    const stranger = await save({ menu: [{ name: 'Their dish', dishId: foreignDish }] });
    expect(stranger.statusCode).toBe(400);
    expect(stranger.body).toContain('is not a dish of your Catalogue');
    const theirs = (await call('GET', '/api/catalogue/courses', foreignBoss, undefined, b)).json<
      { id: string }[]
    >()[0]?.id;
    expect((await save({ menu: [{ name: 'Soup', courseId: theirs }] })).statusCode).toBe(400);
    // Nothing of the refused saves stayed.
    expect((await page()).menu).toHaveLength(3);
    // Typed by name, as before: linked, and under the dish's course.
    await save({ menu: ['  jeera   RICE '] });
    expect((await page()).menuLines).toEqual([
      expect.objectContaining({ dishId: riceDish, courseId: mainCourse, pax: null }),
    ]);
  });

  it('prints the prospectus with its menu, and the copy of a banquet order keeps course and guests', async () => {
    await save({ menu: [{ name: 'Jeera Rice', dishId: riceDish, pax: 15 }, 'Welcome drink'] });
    const paper = await call('GET', `/api/functions/${fid}/prospectus`, boss);
    expect(paper.statusCode).toBe(200);
    expect(paper.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const copy = (await call('POST', `/api/functions/${fid}/copy`, boss)).json<{ id: string }>().id;
    expect((await call('GET', `/api/functions/${copy}`, boss)).json<Page>().menuLines).toEqual([
      expect.objectContaining({ dishId: riceDish, courseId: mainCourse, pax: 15 }),
      expect.objectContaining({ name: 'Welcome drink', courseId: null }),
    ]);
  });
});

const updates = async () =>
  (await call('GET', `/api/functions/${fid}`, boss)).json<{ updates: object[] }>().updates.length;

describe('Phase 24: a menu saved again as it was', () => {
  it('is no change of menu when its lines were added out of the courses’ order', async () => {
    // Dessert first, rice second: read back, the rice comes first.
    await save({
      menu: [
        { name: 'Fruit platter', courseId: dessert },
        { name: 'x', dishId: riceDish },
      ],
    });
    const before = await updates();
    const read = await page();
    expect(read.menu).toEqual(['Jeera Rice', 'Fruit platter']);
    // The form sends the menu as it read it, with only the note changed.
    await save({
      note: 'Only the note',
      menu: read.menuLines.map(({ name, dishId, courseId, pax }) => ({
        name,
        dishId,
        courseId,
        pax,
      })),
    });
    expect(await updates()).toBe(before);
  });

  it('is no change of menu when a line written before courses takes its dish’s course', async () => {
    // As v0.9.1 left it: linked to its dish, with no course.
    await runWithTenant(a.id, async () => {
      await db.deleteFrom('function_items').where('function_id', '=', fid).execute();
      await db
        .insertInto('function_items')
        .values({ function_id: fid, position: 0, name: 'Jeera Rice', dish_id: riceDish })
        .execute();
    });
    const before = await updates();
    const read = await page();
    expect(read.menuLines).toEqual([expect.objectContaining({ dishId: riceDish, courseId: null })]);
    await save({
      note: 'The note again',
      menu: read.menuLines.map(({ name, dishId, courseId, pax }) => ({
        name,
        dishId,
        courseId,
        pax,
      })),
    });
    expect(await updates()).toBe(before);
    expect((await page()).menuLines[0]).toMatchObject({ courseId: mainCourse });
    // A real change is still one.
    await save({ menu: [{ name: 'x', dishId: riceDish, pax: 5 }] });
    expect(await updates()).toBe(before + 1);
  });
});

describe('Phase 24: a banquet order and the stores', () => {
  it('tells those who keep a store when a banquet order is permitted and when its needs change', async () => {
    await save({ menu: [{ name: 'Jeera Rice', dishId: riceDish }] });
    // Not yet permitted: nothing for the stores to do, and nothing given out.
    expect(await told(stores)).toEqual([]);
    expect(
      (await issue('issued', [{ ingredientId: rice, quantity: 1, unitId: units.kg }])).statusCode,
    ).toBe(409);
    expect((await permit()).statusCode).toBe(200);
    // Fewer guests keeps the permission; the stores hear of it.
    expect(
      (await save({ menu: [{ name: 'Jeera Rice', dishId: riceDish }], paxMax: 18 })).json(),
    ).toEqual({
      status: 'permitted',
    });
    await save({ menu: [{ name: 'Jeera Rice', dishId: riceDish }], paxMax: 20 });
    const heard = await told(stores);
    expect(heard.map((n) => n.title)).toEqual([
      'A banquet order is permitted: see what it needs from the stores',
      'What a banquet order needs from the stores has changed',
      'What a banquet order needs from the stores has changed',
    ]);
    for (const n of heard) {
      expect(n.link).toBe('/stores');
      expect(n.body).not.toContain('Synthetic Traders');
    }
  });

  it('shows a store what the banquet order needs against what it has', async () => {
    // Back at the guests that were permitted: the permission stands.
    expect((await page()).status).toBe('permitted');
    const before = (await coming()).find((f) => f.id === fid);
    // 1 kg of rice for 20, none in the store: short.
    expect(before?.lines).toEqual([
      {
        ingredientId: rice,
        name: 'Rice',
        dimension: 'mass',
        need: '1000.000',
        inStock: '0.000',
        out: '0.000',
        short: true,
      },
      expect.objectContaining({ name: 'Salt', need: '20.000', short: true }),
    ]);
    // 5 kg of rice for ₹500 and 1 kg of salt for ₹20 come in.
    await call('POST', `/api/stores/${main}/receipts`, keeper, {
      receivedOn: day(),
      lines: [
        { ingredientId: rice, quantity: 5, unitId: units.kg, pricePaise: 50_000 },
        { ingredientId: salt, quantity: 1, unitId: units.kg, pricePaise: 2000 },
      ],
    });
    const after = (await coming()).find((f) => f.id === fid);
    expect(after?.lines.map((l) => [l.name, l.inStock, l.short])).toEqual([
      ['Rice', '5000.000', false],
      ['Salt', '1000.000', false],
    ]);
    // Never the customer; a student reads none of it.
    const raw = await call('GET', `/api/stores/functions?store=${main}`, keeper);
    for (const secret of ['Synthetic Traders', '9876543210', '35000'])
      expect(raw.body).not.toContain(secret);
    expect((await call('GET', '/api/stores/functions', pupil)).statusCode).toBe(403);
  });

  it('gives out for a banquet order at the store’s average and takes back no more than is out', async () => {
    // Only whoever keeps this store; one ingredient a line.
    expect(
      (await issue('issued', [{ ingredientId: rice, quantity: 1, unitId: units.kg }], otherKeeper))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await issue('issued', [
          { ingredientId: rice, quantity: 1, unitId: units.kg },
          { ingredientId: rice, quantity: 1, unitId: units.kg },
        ])
      ).statusCode,
    ).toBe(400);
    // One sheet sent twice (a lost answer, Save again) gives out once (audit A6).
    const sheet = '01a2a7f0-0000-7000-8000-000000000a06';
    const out = await call('POST', `/api/stores/${main}/issues`, keeper, {
      functionId: fid,
      kind: 'issued',
      clientId: sheet,
      lines: [
        { ingredientId: rice, quantity: 1.2, unitId: units.kg },
        { ingredientId: salt, quantity: 50, unitId: units.g },
      ],
    });
    expect(out.json()).toEqual({ entries: 2 });
    expect(
      (
        await call('POST', `/api/stores/${main}/issues`, keeper, {
          functionId: fid,
          kind: 'issued',
          clientId: sheet,
          lines: [
            { ingredientId: rice, quantity: 1.2, unitId: units.kg },
            { ingredientId: salt, quantity: 50, unitId: units.g },
          ],
        })
      ).json(),
    ).toEqual({ entries: 2 });
    // The same sheet with another quantity: refused, and the first stands (review).
    expect(
      (
        await call('POST', `/api/stores/${main}/issues`, keeper, {
          functionId: fid,
          kind: 'issued',
          clientId: sheet,
          lines: [
            { ingredientId: rice, quantity: 2, unitId: units.kg },
            { ingredientId: salt, quantity: 50, unitId: units.g },
          ],
        })
      ).statusCode,
    ).toBe(409);
    // 1.2 kg at ₹100 a kg is ₹120; 50 g of salt at ₹20 a kg is ₹1.
    expect(await stock(rice)).toMatchObject({ quantity: '3800.000', valuePaise: 38_000 });
    expect((await page()).issuedPaise).toBe(12_100);
    // 200 g of rice comes back, at what it went out for.
    expect(
      (await issue('returned', [{ ingredientId: rice, quantity: 2, unitId: units.kg }])).body,
    ).toContain('Only 1.2 kg of Rice is out');
    expect(
      (await issue('returned', [{ ingredientId: rice, quantity: 200, unitId: units.g }]))
        .statusCode,
    ).toBe(200);
    expect(await stock(rice)).toMatchObject({ quantity: '4000.000', valuePaise: 40_000 });
    expect((await page()).issuedPaise).toBe(10_100);
    const line = (await coming()).find((f) => f.id === fid)?.lines.find((l) => l.name === 'Rice');
    expect(line).toMatchObject({ need: '1000.000', out: '1000.000', short: false });
    // The ingredient's history names the function by its kind and day, never the customer.
    const history = await call('GET', `/api/stores/${main}/stock/${rice}`, keeper);
    expect(
      history.json<{ items: { kind: string; function: object | null }[] }>().items.slice(0, 2),
    ).toEqual([
      expect.objectContaining({ kind: 'returned', function: { nature: 'Lunch', on: day(2) } }),
      expect.objectContaining({ kind: 'issued', function: { nature: 'Lunch', on: day(2) } }),
    ]);
    expect(history.body).not.toContain('Synthetic Traders');
  });

  it('puts what the stores gave out in the register of banquet orders, and an issue undone is not counted', async () => {
    const register = async () =>
      (await call('GET', `/api/functions/register?from=${day(2)}&to=${day(2)}`, boss))
        .json<{ rows: { id: string; issuedPaise: number | null }[] }>()
        .rows.find((r) => r.id === fid);
    expect(await register()).toMatchObject({ issuedPaise: 10_100 });
    // The salt was a mistake: undone, with the reason.
    const entry = (await call('GET', `/api/stores/${main}/stock/${salt}`, keeper)).json<{
      items: { id: string; kind: string }[];
    }>().items[0];
    expect(entry?.kind).toBe('issued');
    expect(
      (
        await call('POST', `/api/stores/${main}/entries/${entry?.id ?? ''}/correct`, keeper, {
          reason: 'Given out twice',
        })
      ).statusCode,
    ).toBe(200);
    expect(await register()).toMatchObject({ issuedPaise: 10_000 });
    expect((await page()).issuedPaise).toBe(10_000);
    expect(await stock(salt)).toMatchObject({ quantity: '1000.000', valuePaise: 2000 });
  });

  it('keeps a banquet order with stock out in the store’s list when it moves far ahead', async () => {
    const menu = [{ name: 'Jeera Rice', dishId: riceDish }];
    const far = (await call('POST', '/api/functions', boss, { ...lunch, menu })).json<{
      id: string;
    }>().id;
    const read = async () =>
      (await call('GET', `/api/functions/${far}`, boss)).json<{ updatedAt: string }>().updatedAt;
    await call('POST', `/api/functions/${far}/send`, boss);
    await call('POST', `/api/functions/${far}/decide`, boss, {
      decision: 'permit',
      updatedAt: await read(),
    });
    const line = [{ ingredientId: rice, quantity: 1, unitId: units.kg }];
    expect((await issue('issued', line, keeper, far)).statusCode).toBe(200);
    // Moved a month on: outside the two weeks the stores look ahead.
    expect(
      (
        await call('PUT', `/api/functions/${far}`, boss, {
          ...lunch,
          menu,
          heldOn: day(30),
          updatedAt: await read(),
        })
      ).statusCode,
    ).toBe(200);
    expect((await coming()).map((f) => f.id)).toContain(far);
    expect((await issue('returned', line, keeper, far)).statusCode).toBe(200);
    expect((await coming()).map((f) => f.id)).not.toContain(far);
  });

  it('gives out nothing once the permission has ended, but still takes back what is out', async () => {
    // A draft in the same days is never the stores' business.
    const draft = (await call('POST', '/api/functions', boss, lunch)).json<{ id: string }>().id;
    await call('POST', `/api/functions/${fid}/withdraw`, boss, { reason: 'Hall closed' });
    expect(
      (await issue('issued', [{ ingredientId: rice, quantity: 1, unitId: units.kg }])).statusCode,
    ).toBe(409);
    // Still listed for the store that has stock out for it, marked as off, so it can come back.
    const listed = await coming();
    expect(listed.map((f) => f.id)).not.toContain(draft);
    expect(listed.find((f) => f.id === fid)).toMatchObject({ open: false });
    // Another store has nothing out for it: not listed there. A store that is not one: 404.
    const other = (await call('POST', '/api/stores', boss, { name: 'Second store' })).json<{
      id: string;
    }>().id;
    expect(
      (await call('GET', `/api/stores/functions?store=${other}`, keeper))
        .json<{ functions: { id: string }[] }>()
        .functions.map((f) => f.id),
    ).not.toContain(fid);
    await call('PATCH', `/api/stores/${other}`, boss, { archived: true });
    expect((await call('GET', `/api/stores/functions?store=${other}`, keeper)).statusCode).toBe(
      404,
    );
    expect((await call('GET', `/api/stores/functions?store=${fid}`, keeper)).statusCode).toBe(404);
    expect(
      (await issue('returned', [{ ingredientId: rice, quantity: 1, unitId: units.kg }])).statusCode,
    ).toBe(200);
    expect(await stock(rice)).toMatchObject({ quantity: '5000.000', valuePaise: 50_000 });
    expect((await page()).issuedPaise).toBe(0);
    // Everything is back: the stores are done with it.
    expect((await coming()).map((f) => f.id)).not.toContain(fid);
    expect((await told(stores)).at(-1)?.title).toBe(
      'A banquet order is off: nothing more is to be issued for it',
    );
    // Another college's function is no function here.
    const theirs = (await call('POST', '/api/functions', foreignBoss, lunch, b)).json<{
      id: string;
    }>().id;
    expect(
      (
        await issue(
          'returned',
          [{ ingredientId: rice, quantity: 1, unitId: units.kg }],
          keeper,
          theirs,
        )
      ).statusCode,
    ).toBe(404);
  });
});

/** A new function of that day, sent and permitted. */
const permitted = async (heldOn: string) => {
  const id = (await call('POST', '/api/functions', boss, { ...lunch, heldOn })).json<{
    id: string;
  }>().id;
  await call('POST', `/api/functions/${id}/send`, boss);
  const read = (await call('GET', `/api/functions/${id}`, boss)).json<{ updatedAt: string }>();
  await call('POST', `/api/functions/${id}/decide`, boss, {
    decision: 'permit',
    updatedAt: read.updatedAt,
  });
  return id;
};

describe('Audit A46: the stores’ banquet orders after months of use', () => {
  it('keeps the coming banquet orders listed, however many past ones had food given out', async () => {
    // 81 functions held a month ago, permitted, whose food was given out and eaten: never back.
    // One through the screens, the rest copies of it (a person's requests are limited a minute).
    const first = await permitted(day(-30));
    const copies = await runWithTenant(a.id, () =>
      sql<{ id: string }>`
        insert into functions
        select (jsonb_populate_record(null::functions, to_jsonb(f) || jsonb_build_object(
          'id', uuidv7(), 'number_seq', f.number_seq + 1000 + g))).*
        from functions f, generate_series(1, 80) g
        where f.id = ${first}
        returning id`.execute(db),
    );
    const past = [first, ...copies.rows.map((r) => r.id)];
    for (const id of past)
      expect(
        (await issue('issued', [{ ingredientId: salt, quantity: 1, unitId: units.g }], keeper, id))
          .statusCode,
      ).toBe(200);
    const next = await permitted(day(4));
    const listed = (await coming()).map((f) => f.id);
    expect(listed).toContain(next);
    // What is out a week after a function's day was used: it is the stores' business no more.
    expect(listed.filter((id) => past.includes(id))).toEqual([]);
  });
});
