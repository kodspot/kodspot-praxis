// Journey J3, lab sessions (SPEC.md section 5), and the syllabus dishes sessions draw on.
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

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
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
  const foreignBoss = await strongSession(app, b, foreignPrincipal);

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
    await refused({ dishIds: dishes.slice(0, 7) }, 'dishIds');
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
  it('needs no dishes and takes none', async () => {
    const { response, id } = await plan(teacher, { kind: 'outside_activity', dishIds: [] });
    expect(response.statusCode).toBe(200);
    expect((await call('GET', `/api/sessions/${id}`, pupil)).json<Summary>()).toMatchObject({
      kind: 'outside_activity',
      dishes: [],
    });
    const withDish = await plan(teacher, { kind: 'outside_activity', dishIds: [dishes[0]] });
    expect(withDish.response.statusCode).toBe(400);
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
