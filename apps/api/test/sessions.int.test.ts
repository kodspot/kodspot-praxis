// Journey J3, lab sessions (SPEC.md section 5), and the syllabus dishes sessions draw on.
import { randomBytes, randomUUID } from 'node:crypto';
import { runWithTenant, sql } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../src/modules/sessions.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  platformDb,
  signIn,
  startApp,
  strongSession,
  type College,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let b: College;
let boss: string;
let teacher: string;
let pupil: string;
let otherPupil: string;
let taught = '';
let untaught = '';
let subjectId = '';
let foreignSubjectId = '';
let dishes: string[] = [];
let foreignDish = '';
let foreignBoss = '';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (method: Method, url: string, cookie: string, payload?: object, college = a) =>
  app.inject(college.host, { method, url, cookie, ...(payload ? { payload } : {}) });

const tag = () => randomBytes(3).toString('hex');
const DAY = 86_400_000;
const day = (offset: number) => todayIn('Asia/Kolkata', new Date(Date.now() + offset * DAY));

interface Summary {
  id: string;
  kind: string;
  batchId: string;
  subjectId: string | null;
  scheduledOn: string;
  startTime: string;
  allowAlternateDish: boolean;
  copiedFromSessionId: string | null;
  dishes: { id: string; archived: boolean }[];
  canManage: boolean;
  labId: string | null;
  labName: string | null;
  endTime: string | null;
  pax: number | null;
  publishState: 'draft' | 'scheduled' | 'published';
  labClashAccepted: boolean;
  pickingClosesAt: string | null;
  items: {
    dishId: string;
    courseId: string | null;
    pax: number | null;
    teamSize: number | null;
    note: string | null;
    taken: number;
    teams: { no: number; students: number }[];
  }[];
}

const lab = (overrides: object = {}) => ({
  kind: 'kitchen_lab',
  batchId: taught,
  scheduledOn: day(0),
  startTime: '09:30',
  dishIds: [dishes[0], dishes[1]],
  ...overrides,
});

async function plan(cookie: string, overrides: object = {}) {
  const response = await call('POST', '/api/sessions', cookie, lab(overrides));
  return { response, id: response.json<{ id?: string }>().id ?? '' };
}

const list = async (cookie: string, range = 'today') =>
  (await call('GET', `/api/sessions?range=${range}`, cookie)).json<{
    today: string;
    sessions: Summary[];
  }>();

const auditActions = (entityId: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('audit_log')
      .select('action')
      .where('entity_id', '=', entityId)
      .orderBy('seq')
      .execute()
      .then((rows) => rows.map((r) => r.action)),
  );

async function makeDish(cookie: string, college: College) {
  const response = await call(
    'POST',
    '/api/catalogue/dishes',
    cookie,
    { code: `D-${tag()}`, name: `Dish ${tag()}`, basePax: 4, lines: [] },
    college,
  );
  return response.json<{ id: string }>().id;
}

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  const [principal, professor, student, otherStudent, foreignPrincipal] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(b, 'principal'),
  ]);
  [boss, teacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, professor),
  ]);
  [pupil, otherPupil] = await Promise.all([
    signIn(app, a, student).then((r) => r.cookie),
    signIn(app, a, otherStudent).then((r) => r.cookie),
  ]);
  foreignBoss = await strongSession(app, b, foreignPrincipal);

  const programme = async (code: string) =>
    (
      await call('POST', '/api/academic/programmes', boss, {
        name: `Programme ${code}`,
        code,
        durationSemesters: 6,
      })
    ).json<{ id: string }>().id;
  const [bhm, other] = await Promise.all([programme(`P-${tag()}`), programme(`Q-${tag()}`)]);
  [taught = '', untaught = ''] = await Promise.all(
    ['2026 A', '2026 B'].map(
      async (name) =>
        (
          await call('POST', '/api/academic/batches', boss, {
            programmeId: bhm,
            name,
            startYear: 2026,
            courseEndsOn: '2029-05-31',
          })
        ).json<{ id: string }>().id,
    ),
  );
  const subject = async (programmeId: string) =>
    (
      await call('POST', '/api/academic/subjects', boss, {
        programmeId,
        semesterNo: 1,
        code: `S-${tag()}`,
        name: 'Food production I',
      })
    ).json<{ id: string }>().id;
  [subjectId, foreignSubjectId] = await Promise.all([subject(bhm), subject(other)]);
  await call('POST', '/api/academic/terms', boss, {
    batchId: taught,
    semesterNo: 1,
    startsOn: day(-30),
    endsOn: day(120),
  });
  await call('POST', `/api/academic/batches/${taught}/faculty`, boss, { userId: professor.id });
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values([
        { batch_id: taught, user_id: student.id, member_kind: 'student' },
        { batch_id: untaught, user_id: otherStudent.id, member_kind: 'student' },
      ])
      .execute(),
  );
  dishes = await Promise.all(Array.from({ length: 8 }, () => makeDish(boss, a)));
  foreignDish = await makeDish(foreignBoss, b);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J3.1: planning a session', () => {
  it('lets the principal plan for any batch, with a subject and another-dish choice', async () => {
    const { response, id } = await plan(boss, {
      batchId: untaught,
      subjectId,
      allowAlternateDish: true,
      startTime: '14:00',
      uploadWindowMinutes: 240,
    });
    expect(response.statusCode).toBe(200);
    const shown = (await call('GET', `/api/sessions/${id}`, boss)).json<Summary>();
    expect(shown).toMatchObject({
      kind: 'kitchen_lab',
      batchId: untaught,
      subjectId,
      startTime: '14:00',
      allowAlternateDish: true,
      canManage: true,
    });
    expect(shown.dishes.map((d) => d.id)).toEqual([dishes[0], dishes[1]]);
    expect(await auditActions(id)).toEqual(['session.created']);
  });

  it('plans a practical once however often the same planner is sent (audit A77)', async () => {
    const clientId = randomUUID();
    const send = (startTime: string) => plan(boss, { batchId: untaught, startTime, clientId });
    const [first, second] = await Promise.all([send('07:00'), send('07:00')]);
    expect([first.response.statusCode, second.response.statusCode]).toEqual([200, 200]);
    expect([first.id, second.id]).toEqual([clientId, clientId]);
    expect(await auditActions(clientId)).toEqual(['session.created']);
    expect((await send('08:00')).response.statusCode).toBe(409);
    // Any other value is a change the first save does not hold, so it is never answered as saved.
    const draft = { batchId: untaught, startTime: '07:00', clientId, publish: 'draft' };
    expect((await plan(boss, draft)).response.statusCode).toBe(409);
  });

  it('lets a professor plan for a batch they teach, in its term, and no other', async () => {
    const { response, id } = await plan(teacher);
    expect(response.statusCode).toBe(200);
    const row = await runWithTenant(a.id, () =>
      db
        .selectFrom('activity_sessions')
        .select(['term_id', 'starts_at'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(row.term_id).not.toBeNull();
    // 09:30 in Kolkata is 04:00 UTC.
    expect(row.starts_at.toISOString()).toBe(`${day(0)}T04:00:00.000Z`);
    expect((await plan(teacher, { batchId: untaught })).response.statusCode).toBe(404);
    expect((await plan(pupil)).response.statusCode).toBe(403);
  });

  it('refuses a menu that breaks the rules', async () => {
    const refused = async (overrides: object, path: string) => {
      const { response } = await plan(boss, overrides);
      expect(response.statusCode).toBe(400);
      expect(response.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe(path);
    };
    // At most 40 dishes (Kishan, 14 Dec 2026; it was 6).
    await refused({ dishIds: Array.from({ length: 41 }, () => randomUUID()) }, 'dishIds');
    await refused({ dishIds: [] }, 'dishIds');
    await refused({ dishIds: [dishes[0], dishes[0]] }, 'dishIds');
    await refused({ allowAlternateDish: true }, 'subjectId');
    await refused({ subjectId: foreignSubjectId }, 'subjectId');
    await refused({ startTime: '25:00' }, 'startTime');
    await refused({ uploadWindowMinutes: 10 }, 'uploadWindowMinutes');
    // Year 0 would reach the database and fail there.
    await refused({ scheduledOn: '0000-01-01' }, 'scheduledOn');
    await refused({ scheduledOn: '2999-01-01' }, 'scheduledOn');
    // Another college's dish is not in this catalogue; another college's batch does not exist.
    await refused({ dishIds: [foreignDish] }, 'dishIds');
    expect((await plan(boss, { batchId: randomUUID() })).response.statusCode).toBe(404);
  });

  it('refuses an archived dish for a new menu but keeps it on a menu that has it', async () => {
    const [kept, spare] = await Promise.all([makeDish(boss, a), makeDish(boss, a)]);
    const { id } = await plan(boss, { dishIds: [kept] });
    for (const dish of [kept, spare])
      await call('POST', `/api/catalogue/dishes/${dish}/status`, boss, { status: 'archived' });
    expect((await plan(boss, { dishIds: [spare] })).response.statusCode).toBe(400);
    const same = await call('PATCH', `/api/sessions/${id}`, boss, {
      scheduledOn: day(1),
      startTime: '10:00',
      dishIds: [kept],
    });
    expect(same.statusCode).toBe(200);
    const added = await call('PATCH', `/api/sessions/${id}`, boss, {
      scheduledOn: day(1),
      startTime: '10:00',
      dishIds: [kept, spare],
    });
    expect(added.statusCode).toBe(400);
    const shown = (await call('GET', `/api/sessions/${id}`, boss)).json<Summary>();
    expect(shown).toMatchObject({ scheduledOn: day(1), startTime: '10:00' });
    expect(shown.dishes).toEqual([expect.objectContaining({ id: kept, archived: true })]);
    expect(await auditActions(id)).toEqual(['session.created', 'session.updated']);
  });
});

describe('J3.2: the student home screen', () => {
  it('shows a batch its sessions for today, and nobody else', async () => {
    const { id: today } = await plan(boss, { scheduledOn: day(0) });
    const { id: tomorrow } = await plan(boss, { scheduledOn: day(1) });
    const { id: elsewhere } = await plan(boss, { batchId: untaught, scheduledOn: day(0) });

    const mine = await list(pupil);
    expect(mine.today).toBe(day(0));
    const shown = mine.sessions.map((s) => s.id);
    expect(shown).toContain(today);
    expect(shown).not.toContain(tomorrow);
    expect(shown).not.toContain(elsewhere);
    expect(mine.sessions.every((s) => !s.canManage)).toBe(true);
    expect((await list(pupil, 'upcoming')).sessions.map((s) => s.id)).toContain(tomorrow);

    const theirs = (await list(otherPupil)).sessions.map((s) => s.id);
    expect(theirs).toContain(elsewhere);
    expect(theirs).not.toContain(today);
    expect((await call('GET', `/api/sessions/${elsewhere}`, pupil)).statusCode).toBe(404);
  });
});

describe('J3.3: copying a session', () => {
  it('copies a past session to another batch and date with its menu', async () => {
    const { id: past } = await plan(teacher, {
      scheduledOn: day(-360),
      dishIds: [dishes[2], dishes[3], dishes[4]],
      subjectId,
      allowAlternateDish: true,
    });
    expect((await list(teacher, 'past')).sessions.map((s) => s.id)).toContain(past);
    const source = (await call('GET', `/api/sessions/${past}`, teacher)).json<Summary>();
    const { response, id } = await plan(boss, {
      batchId: untaught,
      scheduledOn: day(3),
      subjectId: source.subjectId,
      allowAlternateDish: source.allowAlternateDish,
      dishIds: source.dishes.map((d) => d.id),
      copiedFromSessionId: past,
    });
    expect(response.statusCode).toBe(200);
    const copy = (await call('GET', `/api/sessions/${id}`, boss)).json<Summary>();
    expect(copy).toMatchObject({
      batchId: untaught,
      scheduledOn: day(3),
      copiedFromSessionId: past,
    });
    expect(copy.dishes.map((d) => d.id)).toEqual([dishes[2], dishes[3], dishes[4]]);
  });

  it('does not let a professor copy a session they cannot see', async () => {
    const { id: hidden } = await plan(boss, { batchId: untaught, scheduledOn: day(-2) });
    const { response } = await plan(teacher, { copiedFromSessionId: hidden });
    expect(response.statusCode).toBe(404);
  });
});

describe('J3.4: who sees which sessions', () => {
  it('shows a professor only their batches, and the principal every batch', async () => {
    const { id: mine } = await plan(teacher, { scheduledOn: day(2) });
    const { id: notMine } = await plan(boss, { batchId: untaught, scheduledOn: day(2) });

    const professor = (await list(teacher, 'upcoming')).sessions;
    expect(professor.map((s) => s.id)).toContain(mine);
    expect(professor.map((s) => s.id)).not.toContain(notMine);
    expect(professor.every((s) => s.batchId === taught && s.canManage)).toBe(true);

    const principal = (await list(boss, 'upcoming')).sessions.map((s) => s.id);
    expect(principal).toEqual(expect.arrayContaining([mine, notMine]));

    expect((await call('GET', `/api/sessions/${notMine}`, teacher)).statusCode).toBe(404);
    const change = { scheduledOn: day(4), startTime: '11:00', dishIds: [dishes[0]] };
    expect((await call('PATCH', `/api/sessions/${notMine}`, teacher, change)).statusCode).toBe(404);
    expect((await call('POST', `/api/sessions/${notMine}/cancel`, teacher)).statusCode).toBe(404);
    expect((await call('PATCH', `/api/sessions/${mine}`, pupil, change)).statusCode).toBe(403);
  });

  it('lets a professor cancel their own session, which then leaves every list', async () => {
    const { id } = await plan(teacher, { scheduledOn: day(0) });
    expect((await call('POST', `/api/sessions/${id}/cancel`, teacher)).statusCode).toBe(200);
    expect((await list(pupil)).sessions.map((s) => s.id)).not.toContain(id);
    expect((await call('GET', `/api/sessions/${id}`, boss)).statusCode).toBe(404);
    const change = { scheduledOn: day(5), startTime: '11:00', dishIds: [dishes[0]] };
    expect((await call('PATCH', `/api/sessions/${id}`, boss, change)).statusCode).toBe(404);
    expect(await auditActions(id)).toEqual(['session.created', 'session.cancelled']);
    const history = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events')
        .select(['from_status', 'to_status', 'reason'])
        .where('entity_id', '=', id)
        .execute(),
    );
    expect(history).toEqual([{ from_status: 'open', to_status: 'archived', reason: 'cancelled' }]);
  });
});

describe('J3.5: outside activities', () => {
  it('needs no dishes; with none, nothing to record', async () => {
    const { response, id } = await plan(teacher, { kind: 'outside_activity', dishIds: [] });
    expect(response.statusCode).toBe(200);
    expect((await call('GET', `/api/sessions/${id}`, pupil)).json<Summary>()).toMatchObject({
      kind: 'outside_activity',
      dishes: [],
    });
    expect(
      (await call('POST', '/api/records', pupil, { sessionId: id, dishId: dishes[0] })).statusCode,
    ).toBe(400);
  });

  // Kishan, 13 Dec 2026: food cooked at an outside activity is recorded as in a lab (Phase 15h).
  it('takes dishes the students cook there, and they record them as in a lab', async () => {
    const { response, id } = await plan(teacher, {
      kind: 'outside_activity',
      dishIds: [dishes[0]],
    });
    expect(response.statusCode).toBe(200);
    const made = await call('POST', '/api/records', pupil, { sessionId: id, dishId: dishes[0] });
    expect(made.statusCode).toBe(200);
    expect(
      (await call('POST', '/api/records', pupil, { sessionId: id, dishId: dishes[1] })).statusCode,
    ).toBe(400);
  });
});

describe('syllabus dishes', () => {
  it('lets the principal set a subject’s dishes, everyone read them, and audits the change', async () => {
    const url = `/api/academic/subjects/${subjectId}/syllabus`;
    const chosen = [dishes[5], dishes[6], dishes[7]];
    expect((await call('PUT', url, boss, { dishIds: chosen })).statusCode).toBe(200);
    const read = (await call('GET', url, pupil)).json<{ dishes: { id: string }[] }>();
    expect(read.dishes.map((d) => d.id)).toEqual(chosen);
    expect((await call('PUT', url, teacher, { dishIds: [] })).statusCode).toBe(403);
    expect((await call('PUT', url, boss, { dishIds: [foreignDish] })).statusCode).toBe(400);
    expect(await auditActions(subjectId)).toEqual(['subject.created', 'syllabus.updated']);
  });
});

describe('review fixes', () => {
  it('pages through more sessions than fit on one page, each once', async () => {
    // 130 past sessions for a batch, two years back at most, put in directly.
    const { id: template } = await plan(boss, { batchId: untaught, scheduledOn: day(-1) });
    const creator = await runWithTenant(a.id, () =>
      db
        .selectFrom('activity_sessions')
        .select('created_by')
        .where('id', '=', template)
        .executeTakeFirstOrThrow(),
    );
    await runWithTenant(a.id, () =>
      db
        .insertInto('activity_sessions')
        .values(
          Array.from({ length: 130 }, (_, i) => ({
            kind: 'outside_activity',
            batch_id: untaught,
            scheduled_on: day(-400 - i),
            starts_at: new Date(`${day(-400 - i)}T04:00:00.000Z`),
            created_by: creator.created_by,
          })),
        )
        .execute(),
    );
    const seen: string[] = [];
    let cursor = '';
    for (let pages = 0; pages < 10; pages++) {
      const page = (
        await call('GET', `/api/sessions?range=past${cursor ? `&cursor=${cursor}` : ''}`, boss)
      ).json<{ sessions: Summary[]; nextCursor: string | null }>();
      seen.push(...page.sessions.map((s) => s.id));
      if (!page.nextCursor) break;
      cursor = encodeURIComponent(page.nextCursor);
    }
    const expected = await runWithTenant(a.id, () =>
      db
        .selectFrom('activity_sessions')
        .select('id')
        .where('status', '!=', 'archived')
        .where('scheduled_on', '<', day(0))
        .where('scheduled_on', '>=', day(-730))
        .execute(),
    );
    expect(seen.length).toBeGreaterThan(100);
    // A cursor of the right shape but impossible values is refused, not passed to the database.
    for (const bad of [
      `2026-13-99T99:99:99.999Z_${template}`,
      `2026-01-01T00:00:00.000Z_${'-'.repeat(36)}`,
      // Before 1942 India's offset had seconds, which the driver writes in a form Postgres refuses.
      `1900-01-01T00:00:00.000Z_${template}`,
      'nonsense',
    ]) {
      const refused = await call(
        'GET',
        `/api/sessions?range=past&cursor=${encodeURIComponent(bad)}`,
        boss,
      );
      expect(refused.statusCode).toBe(400);
      expect(refused.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe('cursor');
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.toSorted()).toEqual(expected.map((r) => r.id).toSorted());
  });

  it('audits every field a change touches', async () => {
    const { id } = await plan(boss, { scheduledOn: day(6) });
    const change = {
      scheduledOn: day(6),
      startTime: '09:30',
      uploadWindowMinutes: 300,
      subjectId,
      allowAlternateDish: true,
      dishIds: [dishes[0], dishes[1]],
    };
    expect((await call('PATCH', `/api/sessions/${id}`, boss, change)).statusCode).toBe(200);
    const entry = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('entity_id', '=', id)
        .where('action', '=', 'session.updated')
        .executeTakeFirstOrThrow(),
    );
    expect(entry.before).toMatchObject({
      uploadWindowMinutes: 180,
      subjectId: null,
      allowAlternateDish: false,
    });
    expect(entry.after).toMatchObject({
      uploadWindowMinutes: 300,
      subjectId,
      allowAlternateDish: true,
    });
  });

  it('keeps a session’s subject after the subject is archived, but offers no other', async () => {
    const make = async () =>
      (
        await call('POST', '/api/academic/subjects', boss, {
          programmeId: (
            await runWithTenant(a.id, () =>
              db
                .selectFrom('batches')
                .select('programme_id')
                .where('id', '=', taught)
                .executeTakeFirstOrThrow(),
            )
          ).programme_id,
          semesterNo: 2,
          code: `K-${tag()}`,
          name: 'Bakery',
        })
      ).json<{ id: string }>().id;
    const [kept, other] = await Promise.all([make(), make()]);
    const { id } = await plan(boss, {
      subjectId: kept,
      allowAlternateDish: true,
      scheduledOn: day(8),
    });
    await runWithTenant(a.id, () =>
      db
        .updateTable('subjects')
        .set({ status: 'archived' })
        .where('id', 'in', [kept, other])
        .execute(),
    );
    const change = (subject: string) =>
      call('PATCH', `/api/sessions/${id}`, boss, {
        subjectId: subject,
        allowAlternateDish: true,
        scheduledOn: day(8),
        startTime: '11:00',
        dishIds: [dishes[0], dishes[1]],
      });
    expect((await change(kept)).statusCode).toBe(200);
    expect((await change(other)).statusCode).toBe(400);
    expect((await call('GET', `/api/sessions/${id}`, boss)).json<Summary>()).toMatchObject({
      subjectId: kept,
      startTime: '11:00',
    });
  });
});

const newLab = async (name: string) =>
  (await call('POST', '/api/labs', boss, { name })).json<{ id: string }>().id;
const courses = async () =>
  (await call('GET', '/api/catalogue/courses', boss)).json<{ id: string; key: string | null }[]>();
const course = async (key: string) => (await courses()).find((c) => c.key === key)?.id ?? '';
const read = async (cookie: string, id: string) => {
  const response = await call('GET', `/api/sessions/${id}`, cookie);
  return { status: response.statusCode, body: response.json<Summary>() };
};

describe('Phase 15d: the planner', () => {
  it('keeps labs: the principal adds and archives them, a name is used once, others only read', async () => {
    const name = `Training kitchen ${tag()}`;
    const id = await newLab(name);
    expect((await call('POST', '/api/labs', boss, { name: name.toUpperCase() })).statusCode).toBe(
      409,
    );
    expect((await call('POST', '/api/labs', teacher, { name: `Bakery ${tag()}` })).statusCode).toBe(
      403,
    );
    const seen = (await call('GET', '/api/labs', pupil)).json<{ id: string }[]>();
    expect(seen.map((l) => l.id)).toContain(id);
    expect((await call('PATCH', `/api/labs/${id}`, boss, { status: 'archived' })).statusCode).toBe(
      200,
    );
    expect(
      (await call('GET', '/api/labs', teacher)).json<{ id: string }[]>().map((l) => l.id),
    ).not.toContain(id);
    expect(await auditActions(id)).toEqual(['lab.created', 'lab.updated']);
  });

  it('plans a practical by course: up to 40 dishes, each with its pax, team size and note', async () => {
    const soup = await course('soup');
    const many = await Promise.all(Array.from({ length: 41 }, () => makeDish(boss, a)));
    const items = (n: number) => many.slice(0, n).map((dishId) => ({ dishId }));
    const over = await plan(teacher, { dishIds: undefined, items: items(41) });
    expect(over.response.statusCode).toBe(400);
    const { response, id } = await plan(teacher, {
      dishIds: undefined,
      items: [
        { dishId: many[0], courseId: soup, pax: 20, teamSize: 2, note: 'Strain twice.' },
        ...items(40).slice(1),
      ],
      pax: 40,
      startTime: '10:15',
      endTime: '13:45',
    });
    expect(response.statusCode).toBe(200);
    const { body } = await read(teacher, id);
    expect(body).toMatchObject({
      pax: 40,
      startTime: '10:15',
      endTime: '13:45',
      publishState: 'published',
    });
    expect(body.items).toHaveLength(40);
    expect(body.items[0]).toEqual({
      dishId: many[0],
      courseId: soup,
      pax: 20,
      teamSize: 2,
      note: 'Strain twice.',
      taken: 0,
      teams: [],
    });
    expect(body.items[1]).toMatchObject({ pax: null, teamSize: 3 });
    // A menu sent as dishes only, as every menu was before Phase 15d, has no team limit.
    const legacy = await plan(teacher, {});
    expect((await read(teacher, legacy.id)).body.items[0]).toMatchObject({ teamSize: null });
    // The end comes after the start.
    expect(
      (await plan(teacher, { startTime: '13:00', endTime: '12:00' })).response.statusCode,
    ).toBe(400);
  });

  it('keeps a draft or a practical scheduled for later from students, and their sheets', async () => {
    const draft = await plan(teacher, { publish: 'draft', dishIds: [] });
    expect(draft.response.statusCode).toBe(200);
    // Seen from tomorrow, for a practical the day after (audit A60: never after its start).
    const later = await plan(teacher, {
      scheduledOn: day(2),
      publish: 'at',
      publishAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect((await read(teacher, draft.id)).body.publishState).toBe('draft');
    expect((await read(teacher, later.id)).body.publishState).toBe('scheduled');
    for (const id of [draft.id, later.id]) {
      expect((await read(pupil, id)).status).toBe(404);
      expect((await list(pupil, 'upcoming')).sessions.map((x) => x.id)).not.toContain(id);
    }
    expect(
      (await call('POST', '/api/records', pupil, { sessionId: later.id, dishId: dishes[0] }))
        .statusCode,
    ).toBe(404);
    // A practical students see needs a menu.
    expect((await plan(teacher, { dishIds: [] })).response.statusCode).toBe(400);
    // Published, it is theirs.
    const now = await plan(teacher, {});
    expect((await read(pupil, now.id)).status).toBe(200);
  });

  it('warns of a clash in a lab and books anyway only when told, and says so', async () => {
    const kitchen = await newLab(`Kitchen ${tag()}`);
    const other = await newLab(`Kitchen ${tag()}`);
    const at = { labId: kitchen, scheduledOn: day(3), startTime: '11:00', endTime: '13:00' };
    expect((await plan(teacher, at)).response.statusCode).toBe(200);
    const clash = await plan(teacher, { ...at, startTime: '10:00', endTime: '12:00' });
    expect(clash.response.statusCode).toBe(409);
    expect(clash.response.json<{ message: string }>().message).toContain('11:00 to 13:00');
    expect((await plan(teacher, { ...at, labId: other })).response.statusCode).toBe(200);
    expect(
      (await plan(teacher, { ...at, startTime: '13:00', endTime: '15:00' })).response.statusCode,
    ).toBe(200);
    const booked = await plan(teacher, { ...at, bookAnyway: true });
    expect(booked.response.statusCode).toBe(200);
    expect((await read(teacher, booked.id)).body.labClashAccepted).toBe(true);
  });

  it('refuses a dish from a course the college does not offer, on every menu', async () => {
    const alcoholic = await course('beverages_alcoholic');
    const cocktail = (
      await call('POST', '/api/catalogue/dishes', boss, {
        code: `CK-${tag()}`,
        name: `Cocktail ${tag()}`,
        basePax: 4,
        courseId: alcoholic,
        lines: [],
      })
    ).json<{ id: string }>().id;
    const refused = await plan(teacher, { dishIds: [cocktail] });
    expect(refused.response.statusCode).toBe(400);
    expect(refused.response.json<{ message: string }>().message).toContain('does not offer');
    // Put in an offered course on this menu still does not make it offered here.
    const viaItem = await plan(teacher, {
      dishIds: undefined,
      items: [{ dishId: dishes[0], courseId: alcoholic }],
    });
    expect(viaItem.response.statusCode).toBe(400);
    // Nor does putting a not-offered dish in an offered course, or in none (review, 14 Dec 2026).
    for (const courseId of [await course('soup'), null]) {
      const moved = await plan(teacher, {
        dishIds: undefined,
        items: [{ dishId: cocktail, courseId }],
      });
      expect(moved.response.statusCode).toBe(400);
    }
  });

  it('keeps a dish students have started on the menu, and gives a sheet its dish’s pax', async () => {
    const units = (await call('GET', '/api/catalogue/units', boss)).json<
      { id: string; code: string }[]
    >();
    const grams = units.find((u) => u.code === 'g')?.id;
    const rice = (
      await call('POST', '/api/catalogue/ingredients', boss, {
        name: `Rice ${tag()}`,
        defaultUnitId: grams,
      })
    ).json<{ id: string }>().id;
    const pulao = (
      await call('POST', '/api/catalogue/dishes', boss, {
        code: `PU-${tag()}`,
        name: `Pulao ${tag()}`,
        basePax: 4,
        lines: [{ ingredientId: rice, quantity: 250, unitId: grams }],
      })
    ).json<{ id: string }>().id;
    const { id } = await plan(teacher, {
      dishIds: undefined,
      items: [{ dishId: pulao, pax: 20 }, { dishId: dishes[1] }],
      pax: 40,
    });
    const made = await call('POST', '/api/records', pupil, { sessionId: id, dishId: pulao });
    expect(made.statusCode).toBe(200);
    const record = (
      await call('GET', `/api/records/${made.json<{ id: string }>().id}`, pupil)
    ).json<{ pax: number; lines: { quantity: number }[] }>();
    // 250 g for 4 is 1250 g for this menu's 20.
    expect(record).toMatchObject({ pax: 20, lines: [{ quantity: 1250 }] });
    const changes = { scheduledOn: day(0), startTime: '09:30' };
    const dropped = await call('PATCH', `/api/sessions/${id}`, teacher, {
      ...changes,
      items: [{ dishId: dishes[1] }],
    });
    expect(dropped.statusCode).toBe(400);
    expect(dropped.json<{ message: string }>().message).toContain('stays on the menu');
    // Beside it, another dish may go.
    expect(
      (
        await call('PATCH', `/api/sessions/${id}`, teacher, {
          ...changes,
          items: [{ dishId: pulao }],
        })
      ).statusCode,
    ).toBe(200);
  });

  // Review round 1 (14 Dec 2026).
  it('J3.6: a published practical stays published', async () => {
    const { id } = await plan(teacher, {});
    const changes = { scheduledOn: day(0), startTime: '09:30', dishIds: [dishes[0], dishes[1]] };
    for (const publish of [
      { publish: 'draft' },
      { publish: 'at', publishAt: new Date(Date.now() + DAY).toISOString() },
    ]) {
      const back = await call('PATCH', `/api/sessions/${id}`, teacher, { ...changes, ...publish });
      expect(back.statusCode).toBe(400);
    }
    expect((await read(pupil, id)).body.publishState).toBe('published');
  });

  it('keeps what a change leaves out: lab, end, pax, each dish’s settings and the draft', async () => {
    const kitchen = await newLab(`Kitchen ${tag()}`);
    const { id } = await plan(teacher, {
      scheduledOn: day(4),
      labId: kitchen,
      endTime: '12:00',
      pax: 30,
      publish: 'draft',
      dishIds: undefined,
      items: [{ dishId: dishes[0], pax: 12, teamSize: 4, note: 'Bake in batches.' }],
    });
    // A screen from before Phase 15d sends the menu as dishes only.
    const old = await call('PATCH', `/api/sessions/${id}`, teacher, {
      scheduledOn: day(4),
      startTime: '10:00',
      dishIds: [dishes[0], dishes[1]],
    });
    expect(old.statusCode).toBe(200);
    const { body } = await read(teacher, id);
    expect(body).toMatchObject({
      labId: kitchen,
      endTime: '12:00',
      pax: 30,
      publishState: 'draft',
      startTime: '10:00',
    });
    expect(body.items[0]).toEqual({
      dishId: dishes[0],
      courseId: null,
      pax: 12,
      teamSize: 4,
      note: 'Bake in batches.',
      taken: 0,
      teams: [],
    });
    // Added as a dish only, as before Phase 15d: no team limit.
    expect(body.items[1]).toMatchObject({ dishId: dishes[1], teamSize: null });
    // An end left as it was must still come after a new start.
    const late = await call('PATCH', `/api/sessions/${id}`, teacher, {
      scheduledOn: day(4),
      startTime: '12:30',
    });
    expect(late.statusCode).toBe(400);
  });

  it('keeps a draft as a draft in its status, and its publishing in the status history', async () => {
    const { id } = await plan(teacher, { publish: 'draft', dishIds: [] });
    const status = () =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('activity_sessions')
          .select('status')
          .where('id', '=', id)
          .executeTakeFirstOrThrow()
          .then((r) => r.status),
      );
    expect(await status()).toBe('draft');
    const published = await call('PATCH', `/api/sessions/${id}`, teacher, {
      scheduledOn: day(0),
      startTime: '09:30',
      dishIds: [dishes[0]],
      publish: 'now',
    });
    expect(published.statusCode).toBe(200);
    expect(await status()).toBe('open');
    const history = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events')
        .select(['from_status', 'to_status', 'reason'])
        .where('entity_id', '=', id)
        .execute(),
    );
    expect(history).toEqual([{ from_status: 'draft', to_status: 'open', reason: 'published' }]);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('before')
        .where('entity_id', '=', id)
        .where('action', '=', 'session.updated')
        .executeTakeFirstOrThrow(),
    );
    expect(audit.before).toMatchObject({
      labId: null,
      endTime: null,
      pax: null,
      publishState: 'draft',
    });
  });

  it('records a clash booked anyway by ids, never names; and books one lab once at a time', async () => {
    const kitchen = await newLab(`Kitchen ${tag()}`);
    const at = { labId: kitchen, scheduledOn: day(6), startTime: '11:00', endTime: '13:00' };
    const first = await plan(teacher, at);
    const booked = await plan(boss, { ...at, bookAnyway: true });
    expect(booked.response.statusCode).toBe(200);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('after')
        .where('entity_id', '=', booked.id)
        .executeTakeFirstOrThrow(),
    );
    expect(audit.after).toMatchObject({ bookedOver: [first.id] });
    expect(JSON.stringify(audit.after)).not.toContain(' is booked ');
    // Two planners at the same moment: one books it, the other is told of the clash.
    const other = await newLab(`Kitchen ${tag()}`);
    const same = { ...at, labId: other };
    const both = await Promise.all([plan(teacher, same), plan(boss, same)]);
    expect(both.map((x) => x.response.statusCode).toSorted((m, n) => m - n)).toEqual([200, 409]);
  });

  it('keeps a practical changeable when a course on its menu is no longer offered', async () => {
    const extra = await runWithTenant(a.id, () =>
      db
        .insertInto('courses')
        .values({ name: `Course ${tag()}`, position: 900, is_offered: true })
        .returning('id')
        .executeTakeFirstOrThrow()
        .then((r) => r.id),
    );
    const dish = (
      await call('POST', '/api/catalogue/dishes', boss, {
        code: `X-${tag()}`,
        name: `Dish ${tag()}`,
        basePax: 4,
        courseId: extra,
        lines: [],
      })
    ).json<{ id: string }>().id;
    const { id } = await plan(teacher, { dishIds: [dish] });
    expect(
      (await call('POST', '/api/records', pupil, { sessionId: id, dishId: dish })).statusCode,
    ).toBe(200);
    await runWithTenant(a.id, () =>
      db.updateTable('courses').set({ is_offered: false }).where('id', '=', extra).execute(),
    );
    const moved = await call('PATCH', `/api/sessions/${id}`, teacher, {
      scheduledOn: day(0),
      startTime: '10:30',
    });
    expect(moved.statusCode).toBe(200);
    // A new practical still cannot take it.
    expect((await plan(teacher, { dishIds: [dish] })).response.statusCode).toBe(400);
  });
});

/** Students of the taught batch, signed in. */
async function classmates(n: number) {
  const people = await Promise.all(Array.from({ length: n }, () => newPerson(a, 'student')));
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values(people.map((x) => ({ batch_id: taught, user_id: x.id, member_kind: 'student' })))
      .execute(),
  );
  const cookies = await Promise.all(people.map((x) => signIn(app, a, x).then((r) => r.cookie)));
  return people.map((x, i) => ({ id: x.id, cookie: cookies[i] ?? '' }));
}
const join = (cookie: string, sessionId: string, dishId: string) =>
  call('POST', '/api/records', cookie, { sessionId, dishId });
const picking = (minutes: number) =>
  call('PUT', '/api/settings/practicals', boss, { pickingMinutes: minutes });

describe('Phase 21a: who cooks a dish together (Kishan, 21 Dec 2026)', () => {
  it('a student joins the dish’s team or cooks alone, within the professor’s places; the professor moves one', async () => {
    const [p, q, r, s] = await classmates(4);
    const dishId = dishes[0] ?? '';
    const { id } = await plan(teacher, { dishIds: undefined, items: [{ dishId, teamSize: 3 }] });
    const pick = (cookie: string | undefined, team?: number | 'alone') =>
      call('POST', '/api/records', cookie ?? '', {
        sessionId: id,
        dishId,
        ...(team === undefined ? {} : { team }),
      });
    const teams = async () => (await read(pupil, id)).body.items[0]?.teams;
    // The first student is the dish's first team; an app from before teams joins it too.
    const first = await pick(p?.cookie);
    expect(first.statusCode).toBe(200);
    expect((await pick(q?.cookie)).statusCode).toBe(200);
    expect(await teams()).toEqual([{ no: 1, students: 2 }]);
    // A third cooks the same dish separately: a team of their own.
    const alone = await pick(r?.cookie, 'alone');
    expect(alone.statusCode).toBe(200);
    expect(await teams()).toEqual([
      { no: 1, students: 2 },
      { no: 2, students: 1 },
    ]);
    // The professor's places still count every student of the dish, alone or not.
    const full = await pick(s?.cookie, 'alone');
    expect(full.statusCode).toBe(409);
    expect(full.json<{ error: string }>().error).toBe('full');
    // Opening one's own sheet again changes no team, whatever is sent.
    expect((await pick(p?.cookie, 'alone')).json<{ id: string }>().id).toBe(
      first.json<{ id: string }>().id,
    );
    expect(await teams()).toEqual([
      { no: 1, students: 2 },
      { no: 2, students: 1 },
    ]);
    // The professor puts the fourth on the dish, in the second team; a team that is not there is refused.
    const assign = (team: number | 'alone') =>
      call('POST', '/api/records/assign', teacher, {
        sessionId: id,
        dishId,
        studentId: s?.id,
        team,
      });
    expect((await assign(9)).statusCode).toBe(400);
    expect((await assign(2)).statusCode).toBe(200);
    // The professor moves a student to a team of their own, and back into a team.
    const move = (cookie: string, recordId: string, team: number | 'alone') =>
      call('POST', `/api/records/${recordId}/team`, cookie, { team });
    const sheet = first.json<{ id: string }>().id;
    expect((await move(teacher, sheet, 'alone')).json()).toEqual({ teamNo: 3 });
    expect((await move(teacher, sheet, 7)).statusCode).toBe(400);
    expect((await move(teacher, sheet, 2)).json()).toEqual({ teamNo: 2 });
    expect(await teams()).toEqual([
      { no: 1, students: 1 },
      { no: 2, students: 3 },
    ]);
    // A team that emptied gives its number back to the next one who cooks alone.
    expect((await move(teacher, alone.json<{ id: string }>().id, 'alone')).json()).toEqual({
      teamNo: 3,
    });
    // Not a student's to change, and not a professor's of another batch.
    expect((await move(p?.cookie ?? '', sheet, 'alone')).statusCode).toBe(403);
    const colleague = await strongSession(app, a, await newPerson(a, 'professor'));
    expect((await move(colleague, sheet, 'alone')).statusCode).toBe(404);
    // The live view says who is in which team.
    const live = (await call('GET', `/api/sessions/${id}/live`, teacher)).json<{
      dishes: { students: { studentId: string; teamNo: number }[] }[];
    }>();
    const byStudent = new Map(live.dishes[0]?.students.map((x) => [x.studentId, x.teamNo]));
    expect([p, q, r, s].map((x) => byStudent.get(x?.id ?? ''))).toEqual([2, 1, 3, 2]);
  });
});

describe('Phase 21a: the server asks, not the phone’s menu (review, 21 Dec 2026)', () => {
  it('asks how a student cooks a dish others are on, a syllabus dish too; two at once get teams of their own', async () => {
    const [p, q, r, s] = await classmates(4);
    const dishId = dishes[1] ?? '';
    const { id } = await plan(teacher, {
      dishIds: undefined,
      items: [{ dishId, teamSize: null }],
      allowAlternateDish: true,
      subjectId,
    });
    const pick = (cookie: string | undefined, dish: string, team: number | 'alone' | 'ask') =>
      call('POST', '/api/records', cookie ?? '', { sessionId: id, dishId: dish, team });
    // Nobody on it yet: there is nothing to ask.
    expect((await pick(p?.cookie, dishId, 'ask')).statusCode).toBe(200);
    // Someone is: the answer carries the teams as counts, and no sheet is made.
    const asked = await pick(q?.cookie, dishId, 'ask');
    expect(asked.statusCode).toBe(409);
    expect(asked.json()).toMatchObject({
      error: 'choose_team',
      issues: [{ path: 'team.1', message: '1' }],
    });
    expect((await read(pupil, id)).body.items[0]?.taken).toBe(1);
    // Two students cooking alone at the same moment: a team each, never one number twice.
    const both = await Promise.all([q, r].map((x) => pick(x?.cookie, dishId, 'alone')));
    expect(both.map((x) => x.statusCode)).toEqual([200, 200]);
    expect((await read(pupil, id)).body.items[0]?.teams).toEqual([
      { no: 1, students: 1 },
      { no: 2, students: 1 },
      { no: 3, students: 1 },
    ]);
    // The professor puts a student on the dish alone as well.
    expect(
      (
        await call('POST', '/api/records/assign', teacher, {
          sessionId: id,
          dishId,
          studentId: s?.id,
          team: 'alone',
        })
      ).statusCode,
    ).toBe(200);
    expect((await read(pupil, id)).body.items[0]?.teams).toHaveLength(4);
    // A dish from the syllabus, which no menu lists: asked the same way.
    const other = dishes[2] ?? '';
    await call('PUT', `/api/academic/subjects/${subjectId}/syllabus`, boss, { dishIds: [other] });
    const mine = await pick(p?.cookie, other, 'ask');
    expect(mine.statusCode).toBe(200);
    const second = await pick(q?.cookie, other, 'ask');
    expect(second.statusCode).toBe(409);
    expect(second.json<{ error: string }>().error).toBe('choose_team');
    expect((await pick(q?.cookie, other, 1)).statusCode).toBe(200);
    // Another college cannot reach the sheet, and a cancelled practical's teams stay as they were.
    const sheet = mine.json<{ id: string }>().id;
    const move = (cookie: string, college = a) =>
      call('POST', `/api/records/${sheet}/team`, cookie, { team: 'alone' }, college);
    expect((await move(foreignBoss, b)).statusCode).toBe(404);
    expect((await call('POST', `/api/sessions/${id}/cancel`, teacher)).statusCode).toBe(200);
    expect((await move(teacher)).statusCode).toBe(404);
  });
});

describe('Phase 15e: picking dishes with places', () => {
  it('J3.8: gives a dish its places, the last one to one student only, and shows them taken', async () => {
    const [first, second, third, fourth] = await classmates(4);
    const { id } = await plan(teacher, {
      dishIds: undefined,
      items: [
        { dishId: dishes[0], teamSize: 2 },
        { dishId: dishes[1], teamSize: 1 },
      ],
    });
    expect((await join(first?.cookie ?? '', id, dishes[0] ?? '')).statusCode).toBe(200);
    // Two students at the same moment for the last place: one gets it.
    const race = await Promise.all(
      [second, third].map((x) => join(x?.cookie ?? '', id, dishes[0] ?? '')),
    );
    expect(race.map((r) => r.statusCode).toSorted((m, n) => m - n)).toEqual([200, 409]);
    const full = race.find((r) => r.statusCode === 409);
    expect(full?.json<{ error: string }>().error).toBe('full');
    expect(full?.json<{ message: string }>().message).toContain('All 2 places');
    // A student may cook more than one dish, each with its own place.
    expect((await join(first?.cookie ?? '', id, dishes[1] ?? '')).statusCode).toBe(200);
    expect((await join(fourth?.cookie ?? '', id, dishes[1] ?? '')).statusCode).toBe(409);
    // Opening one's own sheet again takes no new place.
    expect((await join(first?.cookie ?? '', id, dishes[0] ?? '')).statusCode).toBe(200);
    const seen = (await read(pupil, id)).body;
    expect(seen.items.map((i) => [i.teamSize, i.taken])).toEqual([
      [2, 2],
      [1, 1],
    ]);
  });

  it('J3.8: closes picking a while after the start; the professor then puts a student on a dish', async () => {
    const [late, other] = await classmates(2);
    // Yesterday's practical, with the college's own rule: picking closes 30 minutes in.
    expect((await picking(30)).statusCode).toBe(200);
    try {
      const { id } = await plan(teacher, {
        scheduledOn: day(-1),
        dishIds: undefined,
        items: [{ dishId: dishes[2], teamSize: 1 }],
      });
      expect((await read(teacher, id)).body.pickingClosesAt).not.toBeNull();
      const closed = await join(late?.cookie ?? '', id, dishes[2] ?? '');
      expect(closed.statusCode).toBe(409);
      expect(closed.json<{ error: string }>().error).toBe('picking_closed');
      // The professor decides, past the places too.
      const assign = (cookie: string, studentId: string) =>
        call('POST', '/api/records/assign', cookie, {
          sessionId: id,
          dishId: dishes[2],
          studentId,
        });
      expect((await assign(teacher, late?.id ?? '')).statusCode).toBe(200);
      expect((await assign(teacher, other?.id ?? '')).statusCode).toBe(200);
      // Their own sheet opens for the student; nobody else's.
      expect((await join(late?.cookie ?? '', id, dishes[2] ?? '')).statusCode).toBe(200);
      expect((await assign(pupil, late?.id ?? '')).statusCode).toBe(403);
      // Only a student of that batch, and only a dish on the menu.
      const outsider = await runWithTenant(a.id, () =>
        db
          .selectFrom('batch_members')
          .select('user_id')
          .where('batch_id', '=', untaught)
          .executeTakeFirstOrThrow(),
      );
      expect((await assign(teacher, outsider.user_id)).statusCode).toBe(400);
      expect(
        (
          await call('POST', '/api/records/assign', teacher, {
            sessionId: id,
            dishId: dishes[3],
            studentId: late?.id,
          })
        ).statusCode,
      ).toBe(400);
      const actions = await runWithTenant(a.id, () =>
        db
          .selectFrom('audit_log')
          .select(['action', 'actor_id'])
          .where('action', '=', 'record.assigned')
          .where('after', '@>', JSON.stringify({ sessionId: id }))
          .execute(),
      );
      expect(actions).toHaveLength(2);
    } finally {
      expect((await picking(0)).statusCode).toBe(200);
    }
    // With picking that never closes (0), yesterday's practical takes students again.
    const { id: open } = await plan(teacher, { scheduledOn: day(-1) });
    expect((await read(teacher, open)).body.pickingClosesAt).toBeNull();
    expect((await join(late?.cookie ?? '', open, dishes[0] ?? '')).statusCode).toBe(200);
  });

  it('J3.8: after picking closes, puts a student on a syllabus dish when the practical allows one (review, 14 Dec 2026)', async () => {
    const [late] = await classmates(1);
    await call('PUT', `/api/academic/subjects/${subjectId}/syllabus`, boss, {
      dishIds: [dishes[5], dishes[6]],
    });
    expect((await picking(30)).statusCode).toBe(200);
    try {
      const { id } = await plan(teacher, {
        scheduledOn: day(-1),
        subjectId,
        allowAlternateDish: true,
      });
      // The student is too late for the syllabus too; the professor is not.
      expect((await join(late?.cookie ?? '', id, dishes[5] ?? '')).statusCode).toBe(409);
      const assign = (dishId: string) =>
        call('POST', '/api/records/assign', teacher, {
          sessionId: id,
          dishId,
          studentId: late?.id,
        });
      expect((await assign(dishes[5] ?? '')).statusCode).toBe(200);
      // Neither on the menu nor in the syllabus.
      expect((await assign(dishes[7] ?? '')).statusCode).toBe(400);
      const live = (await call('GET', `/api/sessions/${id}`, teacher)).json<Summary>();
      expect(live.dishes.map((d) => d.id)).not.toContain(dishes[5]);
    } finally {
      expect((await picking(0)).statusCode).toBe(200);
    }
  });

  it('keeps picking settings for the principal, audited', async () => {
    expect((await call('GET', '/api/settings/practicals', teacher)).statusCode).toBe(403);
    expect((await picking(1441)).statusCode).toBe(400);
    // A blank field is not "never closes" (review, 14 Dec 2026).
    expect(
      (await call('PUT', '/api/settings/practicals', boss, { pickingMinutes: null })).statusCode,
    ).toBe(400);
    expect(
      await runWithTenant(a.id, () =>
        db
          .selectFrom('audit_log')
          .select('action')
          .where('action', '=', 'settings.practicals_changed')
          .execute()
          .then((rows) => rows.length),
      ),
    ).toBeGreaterThan(0);
    expect((await call('GET', '/api/settings/practicals', boss)).json()).toEqual({
      pickingMinutes: 0,
    });
  });
});

describe('Phase 15f: the professor’s live view', () => {
  interface Live {
    dishes: {
      dishId: string;
      teamSize: number | null;
      onMenu: boolean;
      students: { studentId: string; status: string; unpriced: number; photos: number }[];
    }[];
    unplaced: { studentId: string }[];
    students: number;
    syllabus: { dishId: string }[];
  }
  it('shows who is on which dish, how far each sheet is, and who has no dish yet', async () => {
    const [cook, idle] = await classmates(2);
    const { id } = await plan(teacher, {
      dishIds: undefined,
      items: [
        { dishId: dishes[0], teamSize: 2 },
        { dishId: dishes[1], teamSize: 2 },
      ],
    });
    expect((await join(cook?.cookie ?? '', id, dishes[0] ?? '')).statusCode).toBe(200);
    const live = await call('GET', `/api/sessions/${id}/live`, teacher);
    expect(live.statusCode).toBe(200);
    const body = live.json<Live>();
    expect(body.dishes.map((d) => [d.dishId, d.teamSize, d.onMenu])).toEqual([
      [dishes[0], 2, true],
      [dishes[1], 2, true],
    ]);
    expect(body.dishes[0]?.students).toEqual([
      expect.objectContaining({ studentId: cook?.id, status: 'draft', photos: 0 }),
    ]);
    expect(body.unplaced.map((x) => x.studentId)).toContain(idle?.id);
    expect(body.unplaced.map((x) => x.studentId)).not.toContain(cook?.id);
    // Only the staff who manage it: not a student, not another college.
    expect((await call('GET', `/api/sessions/${id}/live`, pupil)).statusCode).toBe(403);
    expect(body.syllabus).toEqual([]);
  });

  it('is for the professors of the batch and the principal only (review, 14 Dec 2026)', async () => {
    const theirs = (
      await call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId: untaught,
        scheduledOn: day(0),
        startTime: '09:30',
        dishIds: [dishes[0]],
      })
    ).json<{ id: string }>().id;
    expect((await call('GET', `/api/sessions/${theirs}/live`, boss)).statusCode).toBe(200);
    // A professor who does not teach that batch, and another college, find nothing.
    expect((await call('GET', `/api/sessions/${theirs}/live`, teacher)).statusCode).toBe(404);
    expect(
      (await call('GET', `/api/sessions/${theirs}/live`, foreignBoss, undefined, b)).statusCode,
    ).toBe(404);
  });

  it('counts the lines still without a price and the ready dish photos only', async () => {
    const units = (await call('GET', '/api/catalogue/units', boss)).json<
      { id: string; code: string }[]
    >();
    const grams = units.find((u) => u.code === 'g')?.id;
    const ingredient = async () =>
      (
        await call('POST', '/api/catalogue/ingredients', boss, {
          name: `Spice ${tag()}`,
          defaultUnitId: grams,
        })
      ).json<{ id: string }>().id;
    const [x, y, z] = [await ingredient(), await ingredient(), await ingredient()];
    const masala = (
      await call('POST', '/api/catalogue/dishes', boss, {
        code: `MS-${tag()}`,
        name: `Masala ${tag()}`,
        basePax: 4,
        lines: [x, y, z].map((ingredientId) => ({ ingredientId, quantity: 10, unitId: grams })),
      })
    ).json<{ id: string }>().id;
    const [cook] = await classmates(1);
    const { id } = await plan(teacher, { dishIds: [masala] });
    const made = await join(cook?.cookie ?? '', id, masala);
    const recordId = made.json<{ id: string }>().id;
    const live = async () =>
      (await call('GET', `/api/sessions/${id}/live`, teacher)).json<{
        dishes: { students: { unpriced: number; photos: number; photoIds: string[] }[] }[];
      }>().dishes[0]?.students[0];
    // Three lines, no college rates: three without a price.
    expect(await live()).toMatchObject({ unpriced: 3, photos: 0 });
    // One needs no price (to taste), one removed: one left.
    await runWithTenant(a.id, async () => {
      const lines = await db
        .selectFrom('record_ingredient_lines')
        .select('id')
        .where('record_id', '=', recordId)
        .orderBy('position')
        .execute();
      await db
        .updateTable('record_ingredient_lines')
        .set({ is_unpriced: true })
        .where('id', '=', lines[0]?.id ?? '')
        .execute();
      await db
        .updateTable('record_ingredient_lines')
        .set({ removed_at: new Date() })
        .where('id', '=', lines[1]?.id ?? '')
        .execute();
      // A ready dish photo counts; one still uploading, and another kind, do not.
      const photo = (status: string, kind: string) => ({
        kind,
        status,
        owner_user_id: cook?.id ?? null,
        entity_type: 'work_record',
        entity_id: recordId,
        object_key: `test/${tag()}`,
        content_type: 'image/jpeg',
        byte_size: 1,
      });
      await db
        .insertInto('media')
        .values([
          photo('ready', 'dish_photo'),
          photo('pending', 'dish_photo'),
          photo('ready', 'share_image'),
        ])
        .execute();
    });
    expect(await live()).toMatchObject({ unpriced: 1, photos: 1 });
    // The photo wall gets the ready dish photo's id only (Phase 15h).
    expect((await live())?.photoIds).toHaveLength(1);
  });

  it('offers the syllabus dishes to put a student on, when the practical allows them', async () => {
    await call('PUT', `/api/academic/subjects/${subjectId}/syllabus`, boss, {
      dishIds: [dishes[0], dishes[6]],
    });
    const { id } = await plan(teacher, { subjectId, allowAlternateDish: true });
    const body = (await call('GET', `/api/sessions/${id}/live`, teacher)).json<{
      syllabus: { dishId: string }[];
    }>();
    // dishes[0] is on the menu already.
    expect(body.syllabus.map((d) => d.dishId)).toEqual([dishes[6]]);
  });
});

describe('Phase 15h: the college’s default look', () => {
  it('is the principal’s to choose, audited, and every visitor of the college gets it', async () => {
    const look = async () =>
      (await call('GET', '/api/bootstrap', pupil)).json<{ defaultTheme: string }>().defaultTheme;
    expect(await look()).toBe('mise');
    expect(
      (await call('PUT', '/api/settings/appearance', teacher, { defaultTheme: 'saffron' }))
        .statusCode,
    ).toBe(403);
    expect(
      (await call('PUT', '/api/settings/appearance', boss, { defaultTheme: '<script>' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call('PUT', '/api/settings/appearance', boss, { defaultTheme: 'saffron' })).statusCode,
    ).toBe(200);
    expect(await look()).toBe('saffron');
    // Another college keeps its own.
    expect(
      (await call('GET', '/api/bootstrap', '', undefined, b)).json<{ defaultTheme: string }>()
        .defaultTheme,
    ).toBe('mise');
    const audited = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('after')
        .where('action', '=', 'settings.appearance_changed')
        .executeTakeFirstOrThrow(),
    );
    expect(audited.after).toEqual({ defaultTheme: 'saffron' });
  });
});

describe('Phase 15i: every sheet of the student’s in one answer', () => {
  it('gives the student their own sheets in full, as their list has them, and nobody else', async () => {
    const { id } = await plan(teacher, {});
    expect((await join(pupil, id, dishes[0] ?? '')).statusCode).toBe(200);
    const mine = (await call('GET', '/api/records/mine', pupil)).json<{ id: string }[]>();
    expect(mine.length).toBeGreaterThan(0);
    const full = await call('GET', '/api/records/mine/full', pupil);
    expect(full.statusCode).toBe(200);
    const sheets = full.json<{ id: string; lines: unknown[]; method: string }[]>();
    expect(sheets.map((s) => s.id).toSorted()).toEqual(mine.map((s) => s.id).toSorted());
    expect(sheets.every((s) => Array.isArray(s.lines))).toBe(true);
    // Another student's answer holds none of these; staff have no sheets to ask for.
    const theirs = (await call('GET', '/api/records/mine/full', otherPupil)).json<
      { id: string }[]
    >();
    expect(theirs.some((s) => mine.some((m) => m.id === s.id))).toBe(false);
    expect((await call('GET', '/api/records/mine/full', teacher)).statusCode).toBe(403);
  });

  it('is limited to 10 an hour for one sign-in: each costs a few queries per sheet', async () => {
    const [student] = await classmates(1);
    const codes: number[] = [];
    for (let n = 0; n < 11; n += 1)
      codes.push((await call('GET', '/api/records/mine/full', student?.cookie ?? '')).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('audit A59: a practical moved to another day', () => {
  it('moves the day and semester of the sheets still on the old day, never a submitted one', async () => {
    const [untouched, ownDate, done] = await classmates(3);
    const dishId = dishes[4] ?? '';
    const { id } = await plan(teacher, { dishIds: [dishId] });
    const sheet = async (cookie: string) =>
      (await join(cookie, id, dishId)).json<{ id: string }>().id;
    const [first, second, third] = [
      await sheet(untouched?.cookie ?? ''),
      await sheet(ownDate?.cookie ?? ''),
      await sheet(done?.cookie ?? ''),
    ];
    // One student wrote another date on their sheet: theirs stays.
    expect(
      (await call('PATCH', `/api/records/${second}`, ownDate?.cookie ?? '', { recordOn: day(-2) }))
        .statusCode,
    ).toBe(200);
    // One sheet is submitted: what was signed stays as it was.
    await runWithTenant(a.id, () =>
      db.updateTable('work_records').set({ status: 'submitted' }).where('id', '=', third).execute(),
    );
    // The second semester's term, and the practical moved into it.
    expect(
      (
        await call('POST', '/api/academic/terms', boss, {
          batchId: taught,
          semesterNo: 2,
          startsOn: day(200),
          endsOn: day(380),
        })
      ).statusCode,
    ).toBe(200);
    const moved = await call('PATCH', `/api/sessions/${id}`, teacher, {
      scheduledOn: day(210),
      startTime: '09:30',
      dishIds: [dishId],
    });
    expect(moved.statusCode).toBe(200);
    const sheets = await runWithTenant(a.id, () =>
      db
        .selectFrom('work_records')
        .select(['id', 'record_on', 'semester_no'])
        .where('session_id', '=', id)
        .execute(),
    );
    const of = (recordId: string) => sheets.find((s) => s.id === recordId);
    expect(of(first)).toMatchObject({ record_on: day(210), semester_no: 2 });
    expect(of(second)).toMatchObject({ record_on: day(-2), semester_no: 1 });
    expect(of(third)).toMatchObject({ record_on: day(0), semester_no: 1 });
  });
});

describe('audit A59 (review): two planners move one practical at once', () => {
  it('leaves the sheets on the day the practical ends on', async () => {
    const [pupilOf] = await classmates(1);
    const dishId = dishes[4] ?? '';
    const { id } = await plan(teacher, { dishIds: [dishId] });
    const sheet = (await join(pupilOf?.cookie ?? '', id, dishId)).json<{ id: string }>().id;
    // Both planners read the practical on its first day, then wait on its row.
    const held = Promise.withResolvers<void>();
    const locked = Promise.withResolvers<void>();
    const holder = platformDb.transaction().execute(async (trx) => {
      await sql`select id from activity_sessions where id = ${id} for update`.execute(trx);
      locked.resolve();
      await held.promise;
    });
    await locked.promise;
    const move = (on: string) =>
      call('PATCH', `/api/sessions/${id}`, teacher, {
        scheduledOn: on,
        startTime: '09:30',
        dishIds: [dishId],
      });
    const both = Promise.all([move(day(5)), move(day(7))]);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    held.resolve();
    await holder;
    expect((await both).map((r) => r.statusCode)).toEqual([200, 200]);
    const [practical, record] = await runWithTenant(a.id, () =>
      Promise.all([
        db
          .selectFrom('activity_sessions')
          .select('scheduled_on')
          .where('id', '=', id)
          .executeTakeFirstOrThrow(),
        db
          .selectFrom('work_records')
          .select('record_on')
          .where('id', '=', sheet)
          .executeTakeFirstOrThrow(),
      ]),
    );
    expect(record.record_on).toBe(practical.scheduled_on);
  });
});

describe('audit A8: a sheet opened by mistake gives its place back', () => {
  it('lets its student, while picking is open, or their professor remove an untouched sheet, audited', async () => {
    const [p, q, r] = await classmates(3);
    const dishId = dishes[0] ?? '';
    const { id } = await plan(teacher, { dishIds: undefined, items: [{ dishId, teamSize: 1 }] });
    const remove = (cookie: string, recordId: string) =>
      call('DELETE', `/api/records/${recordId}`, cookie);
    // One tap by mistake takes the only place.
    const stray = (await join(p?.cookie ?? '', id, dishId)).json<{ id: string }>().id;
    expect((await join(q?.cookie ?? '', id, dishId)).statusCode).toBe(409);
    // Not a classmate's to remove, nor a professor's of another batch.
    expect((await remove(q?.cookie ?? '', stray)).statusCode).toBe(404);
    const colleague = await strongSession(app, a, await newPerson(a, 'professor'));
    expect((await remove(colleague, stray)).statusCode).toBe(404);
    // Its student removes it, and the place is free again.
    expect((await remove(p?.cookie ?? '', stray)).statusCode).toBe(200);
    expect((await call('GET', `/api/records/${stray}`, p?.cookie ?? '')).statusCode).toBe(404);
    const kept = (await join(q?.cookie ?? '', id, dishId)).json<{ id: string }>().id;
    // A sheet with anything written on it stays, for the student and the professor alike.
    await call('PATCH', `/api/records/${kept}`, q?.cookie ?? '', { method: 'Started.' });
    const touched = await remove(q?.cookie ?? '', kept);
    expect(touched.statusCode).toBe(409);
    expect(touched.json<{ error: string }>().error).toBe('touched');
    expect((await remove(teacher, kept)).statusCode).toBe(409);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'actor_id', 'before'])
        .where('entity_id', '=', stray)
        .where('action', '=', 'record.removed')
        .execute(),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actor_id).toBe(p?.id);
    // After picking has closed the student cannot; the professor still can.
    expect((await picking(30)).statusCode).toBe(200);
    try {
      const { id: past } = await plan(teacher, { scheduledOn: day(-1), dishIds: [dishes[1]] });
      const sheet = (
        await call('POST', '/api/records/assign', teacher, {
          sessionId: past,
          dishId: dishes[1],
          studentId: r?.id,
        })
      ).json<{ id: string }>().id;
      const late = await remove(r?.cookie ?? '', sheet);
      expect(late.statusCode).toBe(409);
      expect(late.json<{ error: string }>().error).toBe('picking_closed');
      expect((await remove(teacher, sheet)).statusCode).toBe(200);
    } finally {
      expect((await picking(0)).statusCode).toBe(200);
    }
  });
});

describe('audit A24, A41, A58, A60: the planner', () => {
  it('A24: refuses a save made over a copy someone else changed since, and takes one made over the latest', async () => {
    const { id } = await plan(teacher, { scheduledOn: day(5), dishIds: [dishes[0]] });
    const opened = (await read(teacher, id)).body;
    const version = Reflect.get(opened, 'updatedAt');
    expect(typeof version).toBe('string');
    // The principal adds a dish meanwhile.
    expect(
      (
        await call('PATCH', `/api/sessions/${id}`, boss, {
          scheduledOn: day(5),
          startTime: '09:30',
          dishIds: [dishes[0], dishes[1]],
          updatedAt: version,
        })
      ).statusCode,
    ).toBe(200);
    // The professor's older tab saves a start-time fix with the menu it had.
    const late = await call('PATCH', `/api/sessions/${id}`, teacher, {
      scheduledOn: day(5),
      startTime: '10:00',
      dishIds: [dishes[0]],
      updatedAt: version,
    });
    expect(late.statusCode).toBe(409);
    expect(late.json<{ error: string }>().error).toBe('stale');
    const now = (await read(teacher, id)).body;
    expect(now.dishes.map((d) => d.id)).toEqual([dishes[0], dishes[1]]);
    expect(now.startTime).toBe('09:30');
    // Saved again over what is there now, it is taken.
    const again = await call('PATCH', `/api/sessions/${id}`, teacher, {
      scheduledOn: day(5),
      startTime: '10:00',
      dishIds: [dishes[0], dishes[1]],
      updatedAt: Reflect.get(now, 'updatedAt'),
    });
    expect(again.statusCode).toBe(200);
  });

  it('A41: warns of a banquet order booked in the lab, naming no customer', async () => {
    const kitchen = await newLab(`Kitchen ${tag()}`);
    const host = await newPerson(a, 'principal');
    await runWithTenant(a.id, () =>
      db
        .insertInto('functions')
        .values({
          number_year: 2026,
          number_seq: 9000 + Math.floor(Math.random() * 90_000),
          status: 'permitted',
          nature: 'Lunch',
          party_name: 'Synthetic Party Name',
          lab_id: kitchen,
          held_on: day(6),
          starts_at: new Date(`${day(6)}T05:30:00.000Z`),
          ends_at: new Date(`${day(6)}T09:30:00.000Z`),
          in_charge_id: host.id,
          created_by: host.id,
        })
        .execute(),
    );
    const at = { labId: kitchen, scheduledOn: day(6), startTime: '10:00', endTime: '12:00' };
    const clash = await plan(teacher, at);
    expect(clash.response.statusCode).toBe(409);
    const message = clash.response.json<{ message: string }>().message;
    expect(message).toContain('banquet order from 11:00 to 15:00');
    expect(message).not.toContain('Synthetic Party Name');
    expect((await plan(teacher, { ...at, bookAnyway: true })).response.statusCode).toBe(200);
  });

  it('A58: a removed batch’s practicals still to come are cancelled, and book no lab', async () => {
    const kitchen = await newLab(`Kitchen ${tag()}`);
    const batch = async () =>
      (
        await call('POST', '/api/academic/batches', boss, {
          programmeId: (
            await runWithTenant(a.id, () =>
              db
                .selectFrom('batches')
                .select('programme_id')
                .where('id', '=', taught)
                .executeTakeFirstOrThrow(),
            )
          ).programme_id,
          name: `Merged ${tag()}`,
          startYear: 2026,
          courseEndsOn: '2029-05-31',
        })
      ).json<{ id: string }>().id;
    const [merged, oldStyle] = [await batch(), await batch()];
    const at = { labId: kitchen, scheduledOn: day(8), startTime: '11:00', endTime: '13:00' };
    const coming = await plan(boss, { ...at, batchId: merged });
    const past = await plan(boss, { batchId: merged, scheduledOn: day(-1) });
    expect((await call('POST', `/api/academic/batches/${merged}/archive`, boss)).statusCode).toBe(
      200,
    );
    const status = (id: string) =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('activity_sessions')
          .select('status')
          .where('id', '=', id)
          .executeTakeFirstOrThrow()
          .then((r) => r.status),
      );
    expect(await status(coming.id)).toBe('archived');
    expect(await status(past.id)).not.toBe('archived');
    expect((await plan(teacher, at)).response.statusCode).toBe(200);
    // A batch removed before this was fixed: its practical books nothing either.
    const left = await plan(boss, {
      ...at,
      batchId: oldStyle,
      startTime: '14:00',
      endTime: '15:00',
    });
    const later = await plan(boss, {
      ...at,
      batchId: oldStyle,
      startTime: '16:00',
      endTime: '17:00',
    });
    await runWithTenant(a.id, () =>
      db.updateTable('batches').set({ status: 'archived' }).where('id', '=', oldStyle).execute(),
    );
    expect(left.response.statusCode).toBe(200);
    expect(later.response.statusCode).toBe(200);
    expect(
      (await plan(teacher, { ...at, startTime: '14:00', endTime: '15:00' })).response.statusCode,
    ).toBe(200);
    // Nor does a function planned in the lab at that time hear of it (review).
    expect((await call('PUT', '/api/settings/functions', boss, { enabled: true })).statusCode).toBe(
      200,
    );
    const fn = await call('POST', '/api/functions', boss, {
      ...Object.fromEntries(
        [
          'partyName',
          'billTo',
          'bookedBy',
          'partyMobile',
          'paymentMode',
          'pricePaise',
          'bookedOn',
          'venue',
          'seating',
          'paxMin',
          'paxMax',
          'service',
          'vips',
          'specialArrangements',
          'entranceExit',
          'visitorBook',
          'flowers',
          'otherArrangements',
          'note',
        ].map((k) => [k, null]),
      ),
      nature: 'Meeting',
      idCopyCollected: false,
      menu: [],
      labId: kitchen,
      heldOn: day(8),
      startTime: '16:00',
      endTime: '17:00',
    });
    expect(fn.statusCode).toBe(200);
  });

  it('A60: reads a publish time on the college’s clock, and refuses one after the start', async () => {
    const later = await plan(teacher, {
      scheduledOn: day(4),
      startTime: '09:30',
      publish: 'at',
      publishAt: `${day(3)}T08:00`,
    });
    expect(later.response.statusCode).toBe(200);
    const shown = (await read(teacher, later.id)).body;
    // 08:00 in Kolkata is 02:30 UTC.
    expect(Reflect.get(shown, 'publishedAt')).toBe(`${day(3)}T02:30:00.000Z`);
    expect(Reflect.get(shown, 'publishAtLocal')).toBe(`${day(3)}T08:00`);
    const slip = await plan(teacher, {
      scheduledOn: day(4),
      startTime: '09:30',
      publish: 'at',
      publishAt: `${day(4)}T21:30`,
    });
    expect(slip.response.statusCode).toBe(400);
    expect(slip.response.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe('publishAt');
    // Moving the start before a scheduled publish is refused too.
    const moved = await call('PATCH', `/api/sessions/${later.id}`, teacher, {
      scheduledOn: day(3),
      startTime: '07:00',
    });
    expect(moved.statusCode).toBe(400);
  });
});
