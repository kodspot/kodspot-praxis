// Journey J4, a student's record (SPEC.md section 5): made from the catalogue, scaled, edited line
// by line, missing ingredients requested and approved, and closed to everyone but its student.
import { randomBytes, randomUUID } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

let app: TestApp;
let a: College;
let boss: string;
let teacher: string;
let outsiderTeacher: string;
let pupil: string;
let classmate: string;
let stranger: string;
let units: Record<string, string> = {};
let rice = '';
let ghee = '';
let salt = '';
let dish = '';
let otherDish = '';
let syllabusDish = '';
let session = '';
let openSession = '';
let outside = '';
let taughtBatch = '';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');
const today = () => todayIn('Asia/Kolkata');

interface Line {
  id: string;
  ingredientId: string | null;
  ingredientName: string;
  request: { id: string; status: string } | null;
  quantity: number | null;
  baseQuantity: number | null;
  baseUnitId: string | null;
  unitId: string | null;
  miseEnPlace: string | null;
  isManual: boolean;
  rate: { pricePaise: number; quantity: number; unitId: string; source: string } | null;
  unpriced: boolean;
  amountPaise: number | null;
}
interface RecordView {
  id: string;
  sheetNo: number;
  pax: number;
  basePax: number;
  dishName: string;
  cookingTimeMin: number | null;
  recordOn: string;
  semesterNo: number | null;
  canEdit: boolean;
  lines: Line[];
  method: string;
  referenceMethod: string;
}

const created = async (cookie: string, body: object) => {
  const response = await call('POST', '/api/records', cookie, body);
  return { response, id: response.json<{ id?: string }>().id ?? '' };
};
const read = async (cookie: string, id: string) =>
  (await call('GET', `/api/records/${id}`, cookie)).json<RecordView>();
const payload = (lines: Line[]) =>
  lines.map((l) => ({
    id: l.id,
    ingredientId: l.ingredientId,
    ingredientName: l.ingredientName,
    quantity: l.quantity,
    unitId: l.unitId,
    miseEnPlace: l.miseEnPlace,
    isManual: l.isManual,
  }));

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, professor, otherProfessor, mine, peer, foreigner] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
  ]);
  [boss, teacher, outsiderTeacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, professor),
    strongSession(app, a, otherProfessor),
  ]);
  [pupil, classmate, stranger] = await Promise.all([
    signIn(app, a, mine).then((s) => s.cookie),
    signIn(app, a, peer).then((s) => s.cookie),
    signIn(app, a, foreigner).then((s) => s.cookie),
  ]);
  const listed = (await call('GET', '/api/catalogue/units', boss)).json<
    { id: string; code: string }[]
  >();
  units = Object.fromEntries(listed.map((u) => [u.code, u.id]));
  const ingredient = async (name: string, aliases: string[] = [], unit = 'g') =>
    (
      await call('POST', '/api/catalogue/ingredients', boss, {
        name,
        aliases,
        defaultUnitId: units[unit],
      })
    ).json<{ id: string }>().id;
  [rice, ghee, salt] = await Promise.all([
    ingredient(`Basmati rice ${tag()}`),
    ingredient(`Ghee ${tag()}`, [], 'ml'),
    ingredient(`Salt ${tag()}`, [`namak ${tag()}`]),
  ]);
  const makeDish = async (lines: object[]) =>
    (
      await call('POST', '/api/catalogue/dishes', boss, {
        code: `D-${tag()}`,
        name: `Jeera rice ${tag()}`,
        basePax: 4,
        cookingTimeMin: 25,
        lines,
      })
    ).json<{ id: string }>().id;
  dish = await makeDish([
    { ingredientId: rice, quantity: 250, unitId: units.g, miseEnPlace: 'washed' },
    { ingredientId: ghee, quantity: 30, unitId: units.ml },
    { ingredientId: salt, quantity: 1, unitId: units.tsp },
  ]);
  [otherDish, syllabusDish] = await Promise.all([makeDish([]), makeDish([])]);

  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: 'Hotel management',
      code: `P-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  const batch = async (name: string) =>
    (
      await call('POST', '/api/academic/batches', boss, {
        programmeId,
        name,
        startYear: 2026,
        courseEndsOn: '2029-05-31',
      })
    ).json<{ id: string }>().id;
  const [taught, other] = await Promise.all([batch('A'), batch('B')]);
  taughtBatch = taught;
  const subjectId = (
    await call('POST', '/api/academic/subjects', boss, {
      programmeId,
      semesterNo: 1,
      code: `S-${tag()}`,
      name: 'Food production I',
    })
  ).json<{ id: string }>().id;
  await call('PUT', `/api/academic/subjects/${subjectId}/syllabus`, boss, {
    dishIds: [syllabusDish],
  });
  await call('POST', '/api/academic/terms', boss, {
    batchId: taught,
    semesterNo: 1,
    startsOn: '2026-01-01',
    endsOn: '2030-12-31',
  });
  await call('POST', `/api/academic/batches/${taught}/faculty`, boss, { userId: professor.id });
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values([
        { batch_id: taught, user_id: mine.id, member_kind: 'student' },
        { batch_id: taught, user_id: peer.id, member_kind: 'student' },
        { batch_id: other, user_id: foreigner.id, member_kind: 'student' },
      ])
      .execute(),
  );
  const plan = async (body: object) =>
    (
      await call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId: taught,
        scheduledOn: today(),
        startTime: '09:30',
        dishIds: [dish],
        ...body,
      })
    ).json<{ id: string }>().id;
  [session, openSession, outside] = await Promise.all([
    plan({}),
    plan({ subjectId, allowAlternateDish: true, dishIds: [otherDish] }),
    plan({ kind: 'outside_activity', dishIds: [] }),
  ]);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J4.1: a record made from the catalogue', () => {
  it('fills the header and copies the lines; opening it again finds the same record', async () => {
    const { response, id } = await created(pupil, { sessionId: session, dishId: dish });
    expect(response.statusCode).toBe(200);
    const record = await read(pupil, id);
    expect(record).toMatchObject({
      sheetNo: 1,
      pax: 4,
      basePax: 4,
      cookingTimeMin: 25,
      recordOn: today(),
      semesterNo: 1,
      canEdit: true,
    });
    expect(record.lines.map((l) => [l.ingredientId, l.quantity, l.isManual])).toEqual([
      [rice, 250, false],
      [ghee, 30, false],
      [salt, 1, false],
    ]);
    expect((await created(pupil, { sessionId: session, dishId: dish })).id).toBe(id);
    // Two at once still make one record.
    const both = await Promise.all([
      created(classmate, { sessionId: session, dishId: dish }),
      created(classmate, { sessionId: session, dishId: dish }),
    ]);
    expect(both[0].id).toBe(both[1].id);
  });

  it('refuses an outside activity, and a session of another batch', async () => {
    expect((await created(pupil, { sessionId: outside, dishId: dish })).response.statusCode).toBe(
      400,
    );
    expect(
      (await created(stranger, { sessionId: session, dishId: dish })).response.statusCode,
    ).toBe(404);
  });
});

describe('J4.5: a dish outside the menu', () => {
  it('only when the session allows it, and only from the syllabus', async () => {
    expect(
      (await created(pupil, { sessionId: session, dishId: otherDish })).response.statusCode,
    ).toBe(400);
    expect(
      (await created(pupil, { sessionId: openSession, dishId: syllabusDish })).response.statusCode,
    ).toBe(200);
    expect(
      (await created(pupil, { sessionId: openSession, dishId: dish })).response.statusCode,
    ).toBe(400);
  });
});

describe('J4.2 and J4.3: scaling and editing', () => {
  it('rescales on pax, keeps a hand-changed line, and leaves the catalogue alone', async () => {
    const { id } = await created(pupil, { sessionId: session, dishId: dish });
    let record = await read(pupil, id);
    const [riceLine, gheeLine, saltLine] = record.lines;
    if (!riceLine || !gheeLine || !saltLine) throw new Error('lines missing');
    // Change ghee by hand.
    const edited = await call('PUT', `/api/records/${id}/lines`, pupil, {
      lines: payload([riceLine, { ...gheeLine, quantity: 45, isManual: true }, saltLine]),
    });
    expect(edited.statusCode).toBe(200);
    for (const pax of [10, 3, 7]) {
      const patched = await call('PATCH', `/api/records/${id}`, pupil, { pax });
      expect(patched.statusCode).toBe(200);
    }
    record = await read(pupil, id);
    expect(record.lines.map((l) => [l.quantity, l.isManual])).toEqual([
      [437.5, false],
      [45, true],
      [1.75, false],
    ]);
    // Swap, change the unit, add, remove and reorder in one save.
    const [r0, r1, r2] = record.lines;
    if (!r0 || !r1 || !r2) throw new Error('lines missing');
    const reshaped = await call('PUT', `/api/records/${id}/lines`, pupil, {
      lines: [
        ...payload([{ ...r2, unitId: units.g ?? null }]),
        {
          ingredientId: rice,
          ingredientName: 'anything',
          quantity: 10,
          unitId: units.g,
          miseEnPlace: null,
        },
        ...payload([r0]),
      ],
    });
    expect(reshaped.statusCode).toBe(200);
    record = await read(pupil, id);
    expect(record.lines.map((l) => [l.ingredientId, l.quantity, l.unitId])).toEqual([
      [salt, 1.75, units.g],
      [rice, 10, units.g],
      [rice, 437.5, units.g],
    ]);
    // A line naming a catalogue item takes the item's own name.
    expect(record.lines[1]?.ingredientName).not.toBe('anything');
    const catalogue = (await call('GET', `/api/catalogue/dishes/${dish}`, boss)).json<{
      basePax: number;
      lines: { quantity: number }[];
    }>();
    expect(catalogue.basePax).toBe(4);
    expect(catalogue.lines.map((l) => l.quantity)).toEqual([250, 30, 1]);
  });

  it('refuses another college’s or an archived ingredient, and any change once submitted', async () => {
    const { id } = await created(classmate, { sessionId: session, dishId: dish });
    const record = await read(classmate, id);
    const archived = (
      await call('POST', '/api/catalogue/ingredients', boss, {
        name: `Old spice ${tag()}`,
        defaultUnitId: units.g,
      })
    ).json<{ id: string }>().id;
    await call('POST', `/api/catalogue/ingredients/${archived}/status`, boss, {
      status: 'archived',
    });
    const swap = await call('PUT', `/api/records/${id}/lines`, classmate, {
      lines: [
        {
          ingredientId: archived,
          ingredientName: 'x',
          quantity: 1,
          unitId: null,
          miseEnPlace: null,
        },
      ],
    });
    expect(swap.statusCode).toBe(400);
    await runWithTenant(a.id, () =>
      db.updateTable('work_records').set({ status: 'submitted' }).where('id', '=', id).execute(),
    );
    expect((await call('PATCH', `/api/records/${id}`, classmate, { pax: 5 })).statusCode).toBe(409);
    expect(
      (await call('PUT', `/api/records/${id}/lines`, classmate, { lines: payload(record.lines) }))
        .statusCode,
    ).toBe(409);
  });
});

describe('J4.4: missing ingredients', () => {
  it('keeps a free-text line on one request, and links it once approved', async () => {
    const name = `Kasuri methi ${tag()}`;
    const { id: first } = await created(pupil, { sessionId: openSession, dishId: otherDish });
    const { id: second } = await created(classmate, { sessionId: openSession, dishId: otherDish });
    const typed = (cookie: string, id: string, text: string) =>
      call('PUT', `/api/records/${id}/lines`, cookie, {
        lines: [
          {
            ingredientId: null,
            ingredientName: text,
            quantity: 2,
            unitId: units.g,
            miseEnPlace: null,
            requestIt: true,
          },
        ],
      });
    expect((await typed(pupil, first, name)).statusCode).toBe(200);
    expect((await typed(classmate, second, `  ${name.toUpperCase()} `)).statusCode).toBe(200);
    const [mine, theirs] = await Promise.all([read(pupil, first), read(classmate, second)]);
    expect(mine.lines[0]).toMatchObject({ ingredientId: null, ingredientName: name });
    expect(mine.lines[0]?.request?.id).toBe(theirs.lines[0]?.request?.id);

    // A typed name that is a catalogue item's other name links straight away, with no request.
    const saltAlias = (await call('GET', '/api/catalogue/ingredients', boss))
      .json<{ id: string; aliases: string[] }[]>()
      .find((i) => i.id === salt)?.aliases[0];
    const { id: third } = await created(pupil, { sessionId: openSession, dishId: syllabusDish });
    expect((await typed(pupil, third, (saltAlias ?? '').toUpperCase())).statusCode).toBe(200);
    expect((await read(pupil, third)).lines[0]).toMatchObject({
      ingredientId: salt,
      request: null,
    });

    // Professors decide requests by default (Kishan, 14 Dec 2026); one it was taken from cannot.
    expect((await call('GET', '/api/ingredient-requests', teacher)).statusCode).toBe(200);
    const barred = await newPerson(a, 'professor');
    await call('POST', `/api/people/${barred.id}/grants`, boss, {
      permission: 'catalogue.edit',
      effect: 'deny',
    });
    const barredSession = await strongSession(app, a, barred);
    expect((await call('GET', '/api/ingredient-requests', barredSession)).statusCode).toBe(403);
    const queue = (await call('GET', '/api/ingredient-requests', boss)).json<{
      requests: { id: string; name: string; lines: number }[];
      more: boolean;
    }>();
    const request = queue.requests.find((q) => q.name === name);
    expect(request).toMatchObject({ lines: 2 });
    const approved = await call('POST', `/api/ingredient-requests/${request?.id}/resolve`, boss, {
      action: 'add',
      ingredient: { name: `Dried fenugreek ${tag()}`, aliases: [name], defaultUnitId: units.g },
    });
    expect(approved.statusCode).toBe(200);
    const ingredientId = approved.json<{ ingredientId: string }>().ingredientId;
    for (const [cookie, id] of [
      [pupil, first],
      [classmate, second],
    ] as const) {
      const line = (await read(cookie, id)).lines[0];
      expect(line?.ingredientId).toBe(ingredientId);
      expect(line?.ingredientName).toMatch(/^Dried fenugreek/);
    }
    const again = await call('POST', `/api/ingredient-requests/${request?.id}/resolve`, boss, {
      action: 'reject',
    });
    expect(again.statusCode).toBe(409);
    const history = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events')
        .select(['from_status', 'to_status'])
        .where('entity_id', '=', request?.id ?? '')
        .execute(),
    );
    expect(history).toEqual([{ from_status: 'open', to_status: 'approved' }]);
  });
});

describe('J4.6: only its student changes a record', () => {
  it('hides it from other students, lets its teachers and the principal read it', async () => {
    const { id } = await created(pupil, { sessionId: session, dishId: dish });
    expect((await call('GET', `/api/records/${id}`, classmate)).statusCode).toBe(404);
    expect((await call('GET', `/api/records/${id}`, stranger)).statusCode).toBe(404);
    expect((await call('PATCH', `/api/records/${id}`, classmate, { pax: 2 })).statusCode).toBe(404);
    expect((await call('GET', `/api/records/${id}`, outsiderTeacher)).statusCode).toBe(404);
    const asTeacher = await call('GET', `/api/records/${id}`, teacher);
    expect(asTeacher.statusCode).toBe(200);
    expect(asTeacher.json<RecordView>().canEdit).toBe(false);
    expect((await call('PATCH', `/api/records/${id}`, teacher, { pax: 2 })).statusCode).toBe(403);
    expect((await call('GET', `/api/records/${id}`, boss)).statusCode).toBe(200);
    expect((await call('PATCH', `/api/records/${id}`, boss, { pax: 2 })).statusCode).toBe(403);
  });
});

describe('J4.7: any number of lines', () => {
  it('takes a 60-line record', async () => {
    const { id } = await created(pupil, { sessionId: openSession, dishId: syllabusDish });
    const lines = Array.from({ length: 60 }, (_, i) => ({
      ingredientId: [rice, ghee, salt][i % 3] ?? rice,
      ingredientName: 'x',
      quantity: i + 1,
      unitId: units.g,
      miseEnPlace: `step ${i + 1}`,
    }));
    const saved = await call('PUT', `/api/records/${id}/lines`, pupil, { lines });
    expect(saved.statusCode).toBe(200);
    const record = await read(pupil, id);
    expect(record.lines).toHaveLength(60);
    expect(record.lines.at(-1)?.miseEnPlace).toBe('step 60');
  });
});

const put = (cookie: string, id: string, lines: object[]) =>
  call('PUT', `/api/records/${id}/lines`, cookie, { lines });
const freeText = (name: string, more: object = {}) => ({
  ingredientId: null,
  ingredientName: name,
  quantity: 1,
  unitId: units.g,
  miseEnPlace: null,
  ...more,
});
const queueNames = async () =>
  (await call('GET', '/api/ingredient-requests', boss))
    .json<{ requests: { name: string }[] }>()
    .requests.map((q) => q.name);

/** A new draft record with the dish's lines, in a session of its own. */
async function freshRecord(cookie: string): Promise<string> {
  const sessionId = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId: taughtBatch,
      scheduledOn: today(),
      startTime: '15:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  return (await created(cookie, { sessionId, dishId: dish })).id;
}

describe('review fixes', () => {
  it('makes a request only when asked, and lists only requests a record still uses', async () => {
    const { id } = await created(pupil, { sessionId: session, dishId: dish });
    const half = `Bas ${tag()}`;
    expect((await put(pupil, id, [freeText(half)])).statusCode).toBe(200);
    expect(await queueNames()).not.toContain(half);
    const asked = `Black salt ${tag()}`;
    expect((await put(pupil, id, [freeText(asked, { requestIt: true })])).statusCode).toBe(200);
    expect(await queueNames()).toContain(asked);
    // Retyped to a catalogue item: the request no longer waits for anyone.
    expect((await put(pupil, id, [freeText('x', { ingredientId: rice })])).statusCode).toBe(200);
    expect(await queueNames()).not.toContain(asked);
  });

  it('caps the requests one student has waiting, counting only those a record uses', async () => {
    const { id } = await created(classmate, { sessionId: openSession, dishId: syllabusDish });
    const many = Array.from({ length: 21 }, (_, i) =>
      freeText(`Rare ${tag()} ${i}`, { requestIt: true }),
    );
    // Over the limit the table still saves; the extra name stays plain text, and the answer says so.
    const over = await put(classmate, id, many);
    expect(over.statusCode).toBe(200);
    const saved = over.json<RecordView & { notice: string | null }>();
    expect(saved.notice).toContain('20');
    expect(saved.lines.filter((l) => l.request).length).toBe(20);
    expect(saved.lines[20]).toMatchObject({ ingredientId: null, request: null });
    // Those lines removed, their requests stop counting.
    expect((await put(classmate, id, [])).statusCode).toBe(200);
    const again = await put(classmate, id, [freeText(`Rare ${tag()} new`, { requestIt: true })]);
    expect(again.json<RecordView>().lines[0]?.request).not.toBeNull();
  });

  it('caps the requests one student makes in a day, however many lines are removed (audit A89)', async () => {
    const student = await newPerson(a, 'student');
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({ batch_id: taughtBatch, user_id: student.id, member_kind: 'student' })
        .execute(),
    );
    const cookie = (await signIn(app, a, student)).cookie;
    const { id } = await created(cookie, { sessionId: openSession, dishId: syllabusDish });
    // Twenty asked for and taken away again, three times over: sixty requests made today.
    for (let round = 0; round < 3; round++) {
      const asked = await put(
        cookie,
        id,
        Array.from({ length: 20 }, (_, i) => freeText(`Odd ${tag()} ${i}`, { requestIt: true })),
      );
      expect(asked.json<RecordView>().lines.filter((l) => l.request).length).toBe(20);
      expect((await put(cookie, id, [])).statusCode).toBe(200);
    }
    const more = await put(cookie, id, [freeText(`Odd ${tag()} more`, { requestIt: true })]);
    expect(more.statusCode).toBe(200);
    const saved = more.json<RecordView & { notice: string | null }>();
    expect(saved.lines[0]).toMatchObject({ ingredientId: null, request: null });
    expect(saved.notice).toContain('today');
  });

  it('stores a hand-edit mark even when the quantity typed ends up the same', async () => {
    const id = await freshRecord(pupil);
    const [first, ...rest] = (await read(pupil, id)).lines;
    if (!first) throw new Error('no lines');
    expect(
      (await put(pupil, id, payload([{ ...first, isManual: true }, ...rest]))).statusCode,
    ).toBe(200);
    expect((await read(pupil, id)).lines[0]?.isManual).toBe(true);
  });

  it('keeps lines not changed by hand in step with pax, whatever the screen sent', async () => {
    const id = await freshRecord(pupil);
    const before = (await read(pupil, id)).lines;
    expect((await call('PATCH', `/api/records/${id}`, pupil, { pax: 8 })).statusCode).toBe(200);
    // A screen that had not rescaled yet sends the quantities for 4 people.
    expect((await put(pupil, id, payload(before))).statusCode).toBe(200);
    expect((await read(pupil, id)).lines.map((l) => l.quantity)).toEqual([500, 60, 2]);
  });

  it('keeps a merged link when a screen opened earlier sends the old word, and learns the word', async () => {
    const { id } = await created(pupil, { sessionId: session, dishId: dish });
    const word = `Jeera powder ${tag()}`;
    await put(pupil, id, [freeText(word, { requestIt: true })]);
    const request = (await call('GET', '/api/ingredient-requests', boss))
      .json<{ requests: { id: string; name: string }[] }>()
      .requests.find((q) => q.name === word);
    const merged = await call('POST', `/api/ingredient-requests/${request?.id}/resolve`, boss, {
      action: 'merge',
      ingredientId: salt,
    });
    expect(merged.statusCode).toBe(200);
    const line = (await read(pupil, id)).lines[0];
    // The screen still holds the old word and no item.
    expect((await put(pupil, id, [freeText(word, { id: line?.id })])).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]).toMatchObject({ ingredientId: salt, request: null });
    const aliases = (await call('GET', '/api/catalogue/ingredients', boss))
      .json<{ id: string; aliases: string[] }[]>()
      .find((i) => i.id === salt)?.aliases;
    expect(aliases).toContain(word.toLowerCase());
    const entry = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('entity_id', '=', request?.id ?? '')
        .executeTakeFirstOrThrow(),
    );
    expect(entry.before).toEqual({ status: 'open' });
    expect(entry.after).toEqual({
      status: 'merged',
      ingredientId: salt,
      hasNote: false,
      aliasAdded: true,
    });
    // The item itself changed: audited as a catalogue change (J2.7).
    const itemChange = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('after')
        .where('entity_id', '=', salt)
        .where('action', '=', 'ingredient.updated')
        .executeTakeFirst(),
    );
    expect(itemChange?.after).toEqual({ aliasAdded: word.toLowerCase() });
  });

  it('"Use suggested" puts a hand-changed line back on the recipe, in its unit; nothing else does', async () => {
    const id = await freshRecord(pupil);
    const [riceLine, ...rest] = (await read(pupil, id)).lines;
    if (!riceLine) throw new Error('no lines');
    expect(riceLine.baseUnitId).toBe(units.g);
    // Changed by hand, into kilograms.
    const typed = { ...riceLine, quantity: 0.3, unitId: units.kg ?? null, isManual: true };
    expect((await put(pupil, id, payload([typed, ...rest]))).statusCode).toBe(200);
    expect((await call('PATCH', `/api/records/${id}`, pupil, { pax: 8 })).statusCode).toBe(200);
    // A screen that never saw the change, sending the line as not changed by hand, undoes nothing.
    expect((await put(pupil, id, payload([riceLine, ...rest]))).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]).toMatchObject({ isManual: true });
    // Taken back on purpose: the recipe's 250 g for 4, at 8 people, and in grams again.
    const back = { ...payload([typed])[0], isManual: false, followPax: true };
    expect((await put(pupil, id, [back, ...payload(rest)])).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]).toMatchObject({
      quantity: 500,
      unitId: units.g,
      isManual: false,
    });
    // From then on it follows the pax.
    expect((await call('PATCH', `/api/records/${id}`, pupil, { pax: 2 })).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]?.quantity).toBe(125);
  });

  it('marks a line as changed by hand only when the student says so', async () => {
    // A fresh session, so the record is a new draft with the dish's lines.
    const fresh = (
      await call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId: taughtBatch,
        scheduledOn: today(),
        startTime: '14:00',
        dishIds: [dish],
      })
    ).json<{ id: string }>().id;
    const { id } = await created(classmate, { sessionId: fresh, dishId: dish });
    const record = await read(classmate, id);
    // Quantities scaled on the screen, not typed: not marked.
    const scaled = record.lines.map((l) => ({ ...l, quantity: (l.quantity ?? 1) * 2 }));
    expect((await put(classmate, id, payload(scaled))).statusCode).toBe(200);
    expect((await read(classmate, id)).lines.every((l) => !l.isManual)).toBe(true);
  });

  it('refuses an empty header change, a quantity with no unit, another college’s ingredient', async () => {
    const { id } = await created(pupil, { sessionId: session, dishId: dish });
    expect((await call('PATCH', `/api/records/${id}`, pupil, {})).statusCode).toBe(400);
    const noUnit = await put(pupil, id, [freeText('x', { ingredientId: rice, unitId: null })]);
    expect(noUnit.statusCode).toBe(400);
    expect(noUnit.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe('lines.0.unitId');
    const other = await newCollege();
    const foreign = await runWithTenant(other.id, async () => {
      const unit = await db
        .selectFrom('units')
        .select('id')
        .where('code', '=', 'g')
        .executeTakeFirstOrThrow();
      return (
        await db
          .insertInto('ingredients')
          .values({ name: 'Theirs', normalized_name: `theirs ${tag()}`, default_unit_id: unit.id })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    });
    expect((await put(pupil, id, [freeText('x', { ingredientId: foreign })])).statusCode).toBe(400);
  });

  it('does not offer an archived dish from the syllabus for a new record', async () => {
    const fresh = await (async () =>
      (
        await call('POST', '/api/catalogue/dishes', boss, {
          code: `AR-${tag()}`,
          name: `Archived ${tag()}`,
          basePax: 2,
          lines: [],
        })
      ).json<{ id: string }>().id)();
    const subjectId = (await call('GET', `/api/sessions/${openSession}`, boss)).json<{
      subjectId: string;
    }>().subjectId;
    const current = (await call('GET', `/api/academic/subjects/${subjectId}/syllabus`, boss)).json<{
      dishes: { id: string }[];
    }>();
    await call('PUT', `/api/academic/subjects/${subjectId}/syllabus`, boss, {
      dishIds: [...current.dishes.map((d) => d.id), fresh],
    });
    await call('POST', `/api/catalogue/dishes/${fresh}/status`, boss, { status: 'archived' });
    expect(
      (await created(stranger, { sessionId: openSession, dishId: fresh })).response.statusCode,
    ).toBe(404);
    expect(
      (await created(pupil, { sessionId: openSession, dishId: fresh })).response.statusCode,
    ).toBe(400);
  });
});

/** A session today whose upload window is open for another hour, or one from yesterday. */
async function sessionFor(when: 'open' | 'closed'): Promise<string> {
  const yesterday = todayIn('Asia/Kolkata', new Date(Date.now() - 86_400_000));
  const id = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId: taughtBatch,
      scheduledOn: when === 'open' ? today() : yesterday,
      startTime: '08:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  if (when === 'open')
    await call('POST', `/api/sessions/${id}/upload-window`, boss, { minutes: 60 });
  return id;
}
const submit = (cookie: string, id: string) => call('POST', `/api/records/${id}/submit`, cookie);

describe('J5.5: submit', () => {
  it('names what is missing, then signs off, locks and records the change', async () => {
    const sessionId = await sessionFor('open');
    const { id } = await created(pupil, { sessionId, dishId: dish });
    const lines = (await read(pupil, id)).lines;
    // No method yet, and one quantity cleared.
    await put(
      pupil,
      id,
      payload(
        lines.map((l, i) => (i === 1 ? { ...l, quantity: null, unitId: null, isManual: true } : l)),
      ),
    );
    const missing = await submit(pupil, id);
    expect(missing.statusCode).toBe(400);
    expect(
      Object.keys(
        missing
          .json<{ issues: { path: string }[] }>()
          .issues.reduce((m, i) => ({ ...m, [i.path]: 1 }), {}),
      ),
    ).toEqual(['method', 'lines.1.quantity']);

    await put(pupil, id, payload(lines));
    await call('PATCH', `/api/records/${id}`, pupil, { method: 'Wash, soak, cook.' });
    expect((await submit(classmate, id)).statusCode).toBe(404);
    expect((await submit(teacher, id)).statusCode).toBe(403);
    const done = await submit(pupil, id);
    expect(done.statusCode).toBe(200);
    expect(
      done.json<
        RecordView & { status: string; signoffName: string; submittedAt: string; isLate: boolean }
      >(),
    ).toMatchObject({
      status: 'submitted',
      signoffName: 'Synthetic Person',
      isLate: false,
      canEdit: false,
    });
    expect((await call('PATCH', `/api/records/${id}`, pupil, { pax: 3 })).statusCode).toBe(409);
    expect((await submit(pupil, id)).statusCode).toBe(409);
    const history = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events')
        .select(['from_status', 'to_status'])
        .where('entity_id', '=', id)
        .execute(),
    );
    expect(history).toEqual([{ from_status: 'draft', to_status: 'submitted' }]);
  });

  it('accepts work after the upload window closed, and flags it late', async () => {
    const sessionId = await sessionFor('closed');
    const { id } = await created(classmate, { sessionId, dishId: dish });
    await call('PATCH', `/api/records/${id}`, classmate, { method: 'Cooked at home.' });
    const done = await submit(classmate, id);
    expect(done.statusCode).toBe(200);
    expect(done.json<{ isLate: boolean }>().isLate).toBe(true);
  });
});

describe('J5.4: the upload window', () => {
  it('lets the professor who teaches the batch extend or reopen it, and audits it', async () => {
    const yesterday = todayIn('Asia/Kolkata', new Date(Date.now() - 86_400_000));
    const id = (
      await call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId: taughtBatch,
        scheduledOn: yesterday,
        startTime: '08:00',
        dishIds: [dish],
      })
    ).json<{ id: string }>().id;
    const closedAt = Date.parse(
      (await call('GET', `/api/sessions/${id}`, teacher)).json<{ uploadClosesAt: string }>()
        .uploadClosesAt,
    );
    expect(closedAt).toBeLessThan(Date.now());
    expect(
      (await call('POST', `/api/sessions/${id}/upload-window`, pupil, { minutes: 30 })).statusCode,
    ).toBe(403);
    expect(
      (await call('POST', `/api/sessions/${id}/upload-window`, outsiderTeacher, { minutes: 30 }))
        .statusCode,
    ).toBe(404);
    expect(
      (await call('POST', `/api/sessions/${id}/upload-window`, teacher, { minutes: 5 })).statusCode,
    ).toBe(400);
    const opened = await call('POST', `/api/sessions/${id}/upload-window`, teacher, {
      minutes: 30,
    });
    expect(opened.statusCode).toBe(200);
    const closes = Date.parse(opened.json<{ uploadClosesAt: string }>().uploadClosesAt);
    expect(closes - Date.now()).toBeGreaterThan(25 * 60_000);
    expect(closes - Date.now()).toBeLessThan(31 * 60_000);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('action')
        .where('entity_id', '=', id)
        .orderBy('seq')
        .execute(),
    );
    expect(audit.map((x) => x.action)).toEqual([
      'session.created',
      'session.upload_window_extended',
    ]);
  });
});

describe('review fixes: sign-off', () => {
  it('signs off however long the account name, cut to the sheet’s field', async () => {
    const sessionId = await sessionFor('open');
    const { id } = await created(classmate, { sessionId, dishId: dish });
    await call('PATCH', `/api/records/${id}`, classmate, { method: 'Simmer.' });
    const peerId = (await call('GET', `/api/records/${id}`, classmate)).json<{
      studentId: string;
    }>().studentId;
    await runWithTenant(a.id, () =>
      db
        .updateTable('users')
        .set({ name: 'N'.repeat(200) })
        .where('id', '=', peerId)
        .execute(),
    );
    const done = await call('POST', `/api/records/${id}/submit`, classmate);
    expect(done.statusCode).toBe(200);
    expect(done.json<{ signoffName: string }>().signoffName).toHaveLength(120);
  });
});

const setRate = (ingredientId: string, body: object, cookie = boss) =>
  call('POST', `/api/catalogue/ingredients/${ingredientId}/rates`, cookie, body);

describe('Phase 15b: costing', () => {
  it('copies the college rate onto a new sheet and costs it; a later rate changes no sheet', async () => {
    // ₹95 for 200 g of rice, ₹650 a litre of ghee; salt has no rate.
    expect(
      (await setRate(rice, { pricePaise: 9500, quantity: 200, unitId: units.g })).statusCode,
    ).toBe(200);
    expect(
      (await setRate(ghee, { pricePaise: 65_000, quantity: 1, unitId: units.l })).statusCode,
    ).toBe(200);
    const id = await freshRecord(pupil);
    expect(
      (await read(pupil, id)).lines.map((l) => [l.rate?.source ?? null, l.amountPaise]),
    ).toEqual([
      ['college', 11_875],
      ['college', 1950],
      [null, null],
    ]);
    // The college changes the rice rate: this sheet keeps its copy, a new sheet takes the new one.
    expect(
      (await setRate(rice, { pricePaise: 12_000, quantity: 1, unitId: units.kg })).statusCode,
    ).toBe(200);
    expect((await read(pupil, id)).lines[0]).toMatchObject({
      rate: { pricePaise: 9500, quantity: 200, unitId: units.g, source: 'college' },
      amountPaise: 11_875,
    });
    const next = await freshRecord(classmate);
    expect((await read(classmate, next)).lines[0]?.amountPaise).toBe(3000);
    // Pax rescales the amount with the quantity: 8 people, 500 g.
    expect((await call('PATCH', `/api/records/${id}`, pupil, { pax: 8 })).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]?.amountPaise).toBe(23_750);
    // The history, newest first, with who set each rate.
    const history = (await call('GET', `/api/catalogue/ingredients/${rice}/rates`, boss)).json<
      { pricePaise: number; setBy: string }[]
    >();
    expect(history.slice(0, 2).map((h) => h.pricePaise)).toEqual([12_000, 9500]);
    expect(history[0]?.setBy).toBeTruthy();
  });

  it("takes the student's own rate and a line needing no price; an older app's save keeps the rate", async () => {
    const id = await freshRecord(pupil);
    const lines = (await read(pupil, id)).lines;
    const [r0, r1, r2] = payload(lines);
    if (!r0 || !r1 || !r2) throw new Error('lines missing');
    const mine = { pricePaise: 9500, quantity: 200, unitId: units.g, source: 'blinkit' };
    expect(
      (
        await put(pupil, id, [
          { ...r0, rate: mine },
          { ...r1, rate: null },
          { ...r2, unpriced: true },
        ])
      ).statusCode,
    ).toBe(200);
    expect(
      (await read(pupil, id)).lines.map((l) => [l.rate?.source ?? null, l.unpriced, l.amountPaise]),
    ).toEqual([
      ['blinkit', false, 11_875],
      [null, false, null],
      [null, true, null],
    ]);
    // An app from before costing sends lines with no rate at all: nothing is lost.
    expect((await put(pupil, id, payload(lines))).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]).toMatchObject({ rate: mine, amountPaise: 11_875 });
    expect((await read(pupil, id)).lines[2]?.unpriced).toBe(true);
  });

  it('lets a sheet be made and its pax change though a college rate is a slip; only a typed one is refused', async () => {
    // ₹10 lakh for 1 g of rice: the dish's 250 g line costs far over ₹1 crore.
    expect(
      (await setRate(rice, { pricePaise: 100_000_000, quantity: 1, unitId: units.g })).statusCode,
    ).toBe(200);
    const id = await freshRecord(pupil);
    expect((await read(pupil, id)).lines[0]).toMatchObject({
      rate: { source: 'college' },
      amountPaise: null,
    });
    expect(
      (await call('PATCH', `/api/records/${id}`, pupil, { pax: 9, notes: 'kept' })).statusCode,
    ).toBe(200);
    expect((await read(pupil, id)).lines[0]?.amountPaise).toBeNull();
    // Back to the rice rate the tests after this one expect.
    await setRate(rice, { pricePaise: 12_000, quantity: 1, unitId: units.kg });
  });

  it('keeps "college" only for one of the college\'s rates; anything else is the student\'s own', async () => {
    const id = await freshRecord(pupil);
    const [r0, ...rest] = payload((await read(pupil, id)).lines);
    if (!r0) throw new Error('lines missing');
    const claimed = { pricePaise: 1, quantity: 1, unitId: units.kg, source: 'college' };
    expect((await put(pupil, id, [{ ...r0, rate: claimed }, ...rest])).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]?.rate).toMatchObject({
      pricePaise: 1,
      source: 'other',
    });
    // The lines sent with no rate (as an older app or a replay sends them) keep theirs, untouched.
    expect((await read(pupil, id)).lines[1]?.rate?.source).toBe('college');
    // An earlier college rate still counts as the college's.
    const earlier = { pricePaise: 9500, quantity: 200, unitId: units.g, source: 'college' };
    expect((await put(pupil, id, [{ ...r0, rate: earlier }, ...rest])).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]?.rate?.source).toBe('college');
  });

  it('costs nothing it cannot: units that do not meet, and refuses what is wrong', async () => {
    const id = await freshRecord(pupil);
    const [r0, ...rest] = payload((await read(pupil, id)).lines);
    if (!r0) throw new Error('lines missing');
    // Rice in grams at a price per piece: not costed, not zero.
    const perPiece = { pricePaise: 500, quantity: 1, unitId: units.pc, source: 'market' };
    expect((await put(pupil, id, [{ ...r0, rate: perPiece }, ...rest])).statusCode).toBe(200);
    expect((await read(pupil, id)).lines[0]?.amountPaise).toBeNull();
    // A slip that would cost more than ₹1 crore is refused against its line.
    const huge = { ...r0, quantity: 999_999, unitId: units.kg ?? null, isManual: true };
    const slip = await put(pupil, id, [
      {
        ...huge,
        rate: { pricePaise: 100_000_000, quantity: 0.001, unitId: units.kg, source: 'other' },
      },
      ...rest,
    ]);
    expect(slip.statusCode).toBe(400);
    // A rate in a unit that does not exist.
    const missingUnit = { pricePaise: 100, quantity: 1, unitId: randomUUID(), source: 'market' };
    expect((await put(pupil, id, [{ ...r0, rate: missingUnit }, ...rest])).statusCode).toBe(400);
    // Only catalogue editors set the college's rate, and in a unit of the ingredient's kind.
    expect(
      (await setRate(rice, { pricePaise: 100, quantity: 1, unitId: units.g }, pupil)).statusCode,
    ).toBe(403);
    expect(
      (await setRate(rice, { pricePaise: 100, quantity: 1, unitId: units.pc })).statusCode,
    ).toBe(400);
  });
});

describe('Phase 15c: the reference method', () => {
  it("copies the college's method onto a new sheet; a later edit changes no sheet", async () => {
    const current = (await call('GET', `/api/catalogue/dishes/${dish}`, boss)).json<{
      code: string;
      name: string;
      basePax: number;
      lines: {
        ingredientId: string;
        quantity: number;
        unitId: string;
        miseEnPlace: string | null;
      }[];
    }>();
    const body = {
      code: current.code,
      name: current.name,
      basePax: current.basePax,
      lines: current.lines.map((l) => ({
        ingredientId: l.ingredientId,
        quantity: l.quantity,
        unitId: l.unitId,
        miseEnPlace: l.miseEnPlace,
      })),
    };
    const save = async (method: string) =>
      call('PATCH', `/api/catalogue/dishes/${dish}`, boss, {
        ...body,
        method,
        // The version it is saved from (audit A23).
        updatedAt: (await call('GET', `/api/catalogue/dishes/${dish}`, boss)).json<{
          updatedAt: string;
        }>().updatedAt,
      });
    expect((await save('Wash the rice twice. Temper cumin in ghee.')).statusCode).toBe(200);
    const id = await freshRecord(pupil);
    expect(await read(pupil, id)).toMatchObject({
      referenceMethod: 'Wash the rice twice. Temper cumin in ghee.',
      // The student's own method starts empty: it is theirs to write.
      method: '',
    });
    expect((await save('A later method.')).statusCode).toBe(200);
    expect((await read(pupil, id)).referenceMethod).toBe(
      'Wash the rice twice. Temper cumin in ghee.',
    );
  });
});

describe('Phase 16b: an activity’s sheet (Kishan, 14 Dec 2026; ADR-0028)', () => {
  it('is an activity record, picked beside a dish, that needs its procedure and not ingredients', async () => {
    const t = tag();
    const chair = (
      await call('POST', '/api/catalogue/ingredients', boss, {
        name: `Chair ${t}`,
        defaultUnitId: units.pc,
        kind: 'material',
      })
    ).json<{ id: string }>().id;
    const activity = (
      await call('POST', '/api/catalogue/dishes', boss, {
        kind: 'activity',
        code: `CH-${t}`,
        name: `Chair arrangement ${t}`,
        basePax: 4,
        method: 'Four chairs per table, the seats a hand’s width under the cloth.',
        lines: [{ ingredientId: chair, quantity: 4, unitId: units.pc }],
      })
    ).json<{ id: string }>().id;
    // A combined practical: a dish and an activity on one menu.
    const sessionId = (
      await call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId: taughtBatch,
        scheduledOn: today(),
        startTime: '08:00',
        dishIds: [dish, activity],
      })
    ).json<{ id: string }>().id;
    const { id } = await created(pupil, { sessionId, dishId: activity });
    const sheet = (await call('GET', `/api/records/${id}`, pupil)).json<{
      kind: string;
      lines: { ingredientName: string; quantity: number | null }[];
    }>();
    expect(sheet.kind).toBe('activity');
    expect(sheet.lines.map((l) => l.ingredientName)).toEqual([`Chair ${t}`]);
    // Its own sheet for the dish too, on the same practical.
    expect((await created(pupil, { sessionId, dishId: dish })).response.statusCode).toBe(200);
    // No procedure yet: named.
    const missing = await submit(pupil, id);
    expect(missing.statusCode).toBe(400);
    expect(missing.json<{ issues: { path: string; message: string }[] }>().issues).toEqual([
      { path: 'method', message: 'Write the procedure you followed before submitting.' },
    ]);
    // Written, and the materials left out: submitted.
    await call('PATCH', `/api/records/${id}`, pupil, { method: 'Set 16 chairs at four tables.' });
    await put(pupil, id, []);
    const done = await submit(pupil, id);
    expect(done.statusCode).toBe(200);
    expect(
      (await call('GET', '/api/records/mine', pupil)).json<{ id: string; kind: string }[]>(),
    ).toEqual(expect.arrayContaining([expect.objectContaining({ id, kind: 'activity' })]));
  });
});
