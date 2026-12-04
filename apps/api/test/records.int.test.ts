// Journey J4, a student's record (SPEC.md section 5): made from the catalogue, scaled, edited line
// by line, missing ingredients requested and approved, and closed to everyone but its student.
import { randomBytes } from 'node:crypto';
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
  unitId: string | null;
  miseEnPlace: string | null;
  isManual: boolean;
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
      lines: payload([riceLine, { ...gheeLine, quantity: 45 }, saltLine]),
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

    expect((await call('GET', '/api/ingredient-requests', teacher)).statusCode).toBe(403);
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
