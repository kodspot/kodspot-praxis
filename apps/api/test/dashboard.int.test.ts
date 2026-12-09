// The principal's dashboard (Kishan, 9 Dec 2026): every figure from known data in a fresh college.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collegeToday } from '../src/people.ts';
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
let today: string;

const DAY = 24 * 60 * 60_000;
const daysAgo = (n: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);

type Dashboard = {
  people: {
    students: { active: number; invited: number };
    professors: { active: number; invited: number };
    inviteProblems: number;
  };
  batches: number;
  sessionsToday: number;
  records: {
    submittedThisWeek: number;
    weeks: { weekOf: string; submitted: number }[];
    waiting: number;
    overdue: number;
    oldestWaitDays: number | null;
    reviewDaysMedian: number | null;
  };
  attendance: {
    rate: number | null;
    byBatch: { name: string; rate: number | null; sessions: number }[];
    low: { id: string; name: string; batch: string; rate: number; sessions: number }[];
  };
  dishes: { name: string; records: number }[];
};

const inA = <T>(work: () => Promise<T>) => runWithTenant(a.id, work);

async function batch(programmeId: string, name: string): Promise<string> {
  const made = await app.inject(a.host, {
    method: 'POST',
    url: '/api/academic/batches',
    cookie: boss,
    payload: { programmeId, name, startYear: 2026, courseEndsOn: '2030-05-31' },
  });
  return made.json<{ id: string }>().id;
}

async function student(batchId: string, name: string): Promise<Person> {
  const person = await newPerson(a, 'student');
  await inA(async () => {
    await db.updateTable('users').set({ name }).where('id', '=', person.id).execute();
    await db
      .insertInto('batch_members')
      .values({
        batch_id: batchId,
        user_id: person.id,
        member_kind: 'student',
        joined_on: '2026-01-01',
      })
      .execute();
  });
  return person;
}

/** A session held on a day, with its attendance window, and each student's entry if any. */
async function held(
  batchId: string,
  day: string,
  createdBy: string,
  entries: [Person, 'present' | 'late' | 'absent' | 'excused'][],
): Promise<string> {
  return inA(async () => {
    const session = await db
      .insertInto('activity_sessions')
      .values({
        kind: 'kitchen_lab',
        batch_id: batchId,
        scheduled_on: day,
        starts_at: new Date(`${day}T03:30:00Z`),
        created_by: createdBy,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const opened = new Date(`${day}T03:30:00Z`);
    await db
      .insertInto('attendance_windows')
      .values({
        session_id: session.id,
        opened_by: createdBy,
        opened_at: opened,
        closes_at: new Date(opened.getTime() + 10 * 60_000),
        closed_at: new Date(opened.getTime() + 10 * 60_000),
        secret_encrypted: null,
      })
      .execute();
    for (const [person, status] of entries)
      await db
        .insertInto('attendance_entries')
        .values({ session_id: session.id, student_id: person.id, status, method: 'scan' })
        .execute();
    return session.id;
  });
}

let s1: Person;
let s2: Person;
let s3: Person;
let s4: Person;
let professor: Person;

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  boss = await strongSession(app, a, await newPerson(a, 'principal'));
  today = await inA(() => collegeToday(db));
  const programme = await app.inject(a.host, {
    method: 'POST',
    url: '/api/academic/programmes',
    cookie: boss,
    payload: { name: 'Bachelor of Hotel Management', code: 'BHM', durationSemesters: 8 },
  });
  const programmeId = programme.json<{ id: string }>().id;
  const batchA = await batch(programmeId, '2026 A');
  const batchB = await batch(programmeId, '2026 B');
  [s1, s2, s3, s4] = await Promise.all([
    student(batchA, 'Aarav Synthetic'),
    student(batchA, 'Bela Synthetic'),
    student(batchA, 'Chirag Synthetic'),
    student(batchB, 'Diya Synthetic'),
  ]);
  professor = await newPerson(a, 'professor');

  // An invited student whose invite bounced.
  const invited = await app.inject(a.host, {
    method: 'POST',
    url: '/api/people',
    cookie: boss,
    payload: {
      name: 'Esha Synthetic',
      email: `${randomBytes(5).toString('hex')}@example.com`,
      role: 'student',
      urn: `URN-${randomBytes(3).toString('hex')}`,
      dateOfBirth: '2005-01-01',
    },
  });
  const invitedId = invited.json<{ id: string }>().id;
  await inA(() =>
    db
      .updateTable('email_messages')
      .set({ status: 'bounced' })
      .where('user_id', '=', invitedId)
      .execute(),
  );

  // Batch A: four sessions in the last month. Aarav at all; Bela at one (late), nowhere else;
  // Chirag excused twice and there twice. Batch B: one session, Diya there.
  for (const n of [1, 2, 3, 4]) {
    const entries: [Person, 'present' | 'late' | 'absent' | 'excused'][] = [
      [s1, 'present'],
      [s3, n <= 2 ? 'excused' : 'present'],
    ];
    if (n === 1) entries.push([s2, 'late']);
    await held(batchA, daysAgo(n), professor.id, entries);
  }
  await held(batchB, daysAgo(2), professor.id, [[s4, 'present']]);
  // Two sessions today, not yet held (no attendance window), one of them cancelled: only the
  // first counts as today's.
  await inA(() =>
    db
      .insertInto('activity_sessions')
      .values(
        (['open', 'archived'] as const).map((status) => ({
          kind: 'kitchen_lab',
          batch_id: batchB,
          scheduled_on: today,
          starts_at: new Date(),
          created_by: professor.id,
          status,
        })),
      )
      .execute(),
  );

  // Records: three of one dish by Aarav. One submitted 10 days ago (overdue), one today, one
  // reviewed two days after it was submitted.
  await inA(async () => {
    const dish = await db
      .insertInto('dishes')
      .values({ code: 'JR-01', name: 'Jeera rice', base_pax: 4 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sessionIds = (
      await db
        .selectFrom('activity_sessions')
        .select('id')
        .where('batch_id', '=', batchA)
        .orderBy('scheduled_on')
        .execute()
    ).map((r) => r.id);
    const record = (sheet: number, status: string, submittedAt: Date) =>
      db
        .insertInto('work_records')
        .values({
          session_id: sessionIds[sheet - 1] ?? '',
          student_id: s1.id,
          dish_id: dish.id,
          sheet_no: sheet,
          record_on: submittedAt.toISOString().slice(0, 10),
          base_pax: 4,
          pax: 4,
          dish_name: 'Jeera rice',
          status,
          submitted_at: submittedAt,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    await record(1, 'submitted', new Date(Date.now() - 10 * DAY));
    await record(2, 'submitted', new Date());
    const submitted = new Date(Date.now() - 5 * DAY);
    const reviewed = await record(3, 'reviewed', submitted);
    await db
      .insertInto('assessments')
      .values({
        record_id: reviewed.id,
        assessor_id: professor.id,
        status: 'signed_off',
        signed_off_at: new Date(submitted.getTime() + 2 * DAY),
        signoff_name: 'Synthetic Professor',
      })
      .execute();
  });

  // Another college's student: never counted here.
  const b = await newCollege();
  await newPerson(b, 'student');
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('the principal’s dashboard', () => {
  it('counts people, batches, today’s sessions and invites that did not arrive', async () => {
    const view = (
      await app.inject(a.host, { method: 'GET', url: '/api/dashboard', cookie: boss })
    ).json<Dashboard>();
    expect(view.people).toEqual({
      students: { active: 4, invited: 1 },
      professors: { active: 1, invited: 0 },
      inviteProblems: 1,
    });
    expect(view.batches).toBe(2);
    expect(view.sessionsToday).toBe(1);
  });

  it('follows records week by week, and the reviews waiting and their turnaround', async () => {
    const { records, dishes } = (
      await app.inject(a.host, { method: 'GET', url: '/api/dashboard', cookie: boss })
    ).json<Dashboard>();
    expect(records.weeks).toHaveLength(8);
    expect(records.weeks.reduce((sum, w) => sum + w.submitted, 0)).toBe(3);
    expect(records.weeks.at(-1)?.weekOf).toBe(
      new Date(
        Date.parse(`${today}T00:00:00Z`) -
          ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) * DAY,
      )
        .toISOString()
        .slice(0, 10),
    );
    expect(records.submittedThisWeek).toBe(records.weeks.at(-1)?.submitted);
    expect(records.submittedThisWeek).toBeGreaterThanOrEqual(1);
    expect(records).toMatchObject({
      waiting: 2,
      overdue: 1,
      oldestWaitDays: 10,
      reviewDaysMedian: 2,
    });
    expect(dishes).toEqual([{ name: 'Jeera rice', records: 3 }]);
  });

  it('works out attendance by batch, leaving excused sessions out, and names who needs a word', async () => {
    const { attendance } = (
      await app.inject(a.host, { method: 'GET', url: '/api/dashboard', cookie: boss })
    ).json<Dashboard>();
    // Aarav 4/4, Bela 1/4, Chirag 2/2 (two excused), Diya 1/1: 8 of 11.
    expect(attendance.rate).toBe(0.727);
    expect(attendance.byBatch).toEqual([
      { batchId: expect.any(String), name: '2026 A', rate: 0.7, sessions: 4 },
      { batchId: expect.any(String), name: '2026 B', rate: 1, sessions: 1 },
    ]);
    expect(attendance.low).toEqual([
      { id: s2.id, name: 'Bela Synthetic', batch: '2026 A', rate: 0.25, sessions: 4 },
    ]);
  });

  it('is the principal’s: a professor and a student are refused', async () => {
    const teacher = await strongSession(app, a, professor);
    const pupil = (await signIn(app, a, s1)).cookie;
    for (const cookie of [teacher, pupil])
      expect(
        (await app.inject(a.host, { method: 'GET', url: '/api/dashboard', cookie })).statusCode,
      ).toBe(403);
  });
});
