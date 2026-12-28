// The principal's dashboard (Kishan, 9 Dec 2026): every figure from known data in a fresh college.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dashboard } from '../src/modules/dashboard.ts';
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
    lowTotal: number;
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
let s5: Person;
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
    // Each record with the status history the app writes when it is sent and reviewed.
    const record = async (
      sheet: number,
      status: string,
      submittedAt: Date | null,
      sentAt: Date,
    ) => {
      const row = await db
        .insertInto('work_records')
        .values({
          session_id: sessionIds[sheet - 1] ?? '',
          student_id: s1.id,
          dish_id: dish.id,
          sheet_no: sheet,
          record_on: sentAt.toISOString().slice(0, 10),
          base_pax: 4,
          pax: 4,
          dish_name: 'Jeera rice',
          status,
          submitted_at: submittedAt,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('status_events')
        .values({
          entity_type: 'work_record',
          entity_id: row.id,
          from_status: 'draft',
          to_status: 'submitted',
          at: sentAt,
        })
        .execute();
      return row;
    };
    const tenDays = new Date(Date.now() - 10 * DAY);
    await record(1, 'submitted', tenDays, tenDays);
    const justNow = new Date();
    await record(2, 'submitted', justNow, justNow);
    const submitted = new Date(Date.now() - 5 * DAY);
    const reviewed = await record(3, 'reviewed', submitted, submitted);
    await db
      .insertInto('status_events')
      .values({
        entity_type: 'work_record',
        entity_id: reviewed.id,
        from_status: 'submitted',
        to_status: 'reviewed',
        at: new Date(submitted.getTime() + 2 * DAY),
      })
      .execute();
    // Amended today: its sign-off time moves, its first sign-off does not.
    await db
      .insertInto('assessments')
      .values({
        record_id: reviewed.id,
        assessor_id: professor.id,
        status: 'signed_off',
        signed_off_at: new Date(),
        signoff_name: 'Synthetic Professor',
      })
      .execute();
    // Sent three days ago and returned since: it still counts in the week it was sent.
    const returned = await record(4, 'draft', null, new Date(Date.now() - 3 * DAY));
    await db
      .insertInto('status_events')
      .values({
        entity_type: 'work_record',
        entity_id: returned.id,
        from_status: 'submitted',
        to_status: 'draft',
      })
      .execute();
  });

  // A student who moved from batch A to batch C two days ago, absent from all four of their
  // sessions: one person at 0%, named by the batch they are in now. Batch C's two sessions
  // closed, a third still open (not counted yet); batch B's second session marked by hand.
  const batchC = await batch(programmeId, '2026 C');
  s5 = await newPerson(a, 'student');
  await inA(async () => {
    await db
      .updateTable('users')
      .set({ name: 'Farhan Synthetic' })
      .where('id', '=', s5.id)
      .execute();
    await db
      .insertInto('batch_members')
      .values([
        {
          batch_id: batchA,
          user_id: s5.id,
          member_kind: 'student',
          joined_on: '2026-01-01',
          left_on: daysAgo(2),
        },
        { batch_id: batchC, user_id: s5.id, member_kind: 'student', joined_on: daysAgo(2) },
      ])
      .execute();
  });
  await held(batchC, daysAgo(2), professor.id, []);
  await held(batchC, daysAgo(1), professor.id, []);
  await inA(async () => {
    const open = await db
      .insertInto('activity_sessions')
      .values({
        kind: 'kitchen_lab',
        batch_id: batchC,
        scheduled_on: daysAgo(1),
        starts_at: new Date(),
        created_by: professor.id,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('attendance_windows')
      .values({
        session_id: open.id,
        opened_by: professor.id,
        opened_at: new Date(),
        closes_at: new Date(Date.now() + 10 * 60_000),
        secret_encrypted: Buffer.alloc(60, 1),
      })
      .execute();
    const byHand = await db
      .insertInto('activity_sessions')
      .values({
        kind: 'kitchen_lab',
        batch_id: batchB,
        scheduled_on: daysAgo(3),
        starts_at: new Date(`${daysAgo(3)}T03:30:00Z`),
        created_by: professor.id,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('attendance_entries')
      .values({ session_id: byHand.id, student_id: s4.id, status: 'present', method: 'manual' })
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
      students: { active: 5, invited: 1 },
      professors: { active: 1, invited: 0 },
      inviteProblems: 1,
    });
    expect(view.batches).toBe(3);
    expect(view.sessionsToday).toBe(1);
  });

  it('follows records week by week, and the reviews waiting and their turnaround', async () => {
    const { records, dishes } = (
      await app.inject(a.host, { method: 'GET', url: '/api/dashboard', cookie: boss })
    ).json<Dashboard>();
    expect(records.weeks).toHaveLength(8);
    // Four sent, the returned one included.
    expect(records.weeks.reduce((sum, w) => sum + w.submitted, 0)).toBe(4);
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
    expect(dishes).toEqual([{ name: 'Jeera rice', records: 4 }]);
  });

  it('works out attendance by batch, leaving excused sessions out, and names who needs a word', async () => {
    const { attendance } = (
      await app.inject(a.host, { method: 'GET', url: '/api/dashboard', cookie: boss })
    ).json<Dashboard>();
    // A: Aarav 4/4, Bela 1/4, Chirag 2/2 (two excused), Farhan 0/2 = 7 of 12. B: Diya 2/2, one
    // marked by hand. C: Farhan 0/2; its open session not counted. In all, 9 of 16.
    expect(attendance.rate).toBe(0.563);
    expect(attendance.byBatch).toEqual([
      { batchId: expect.any(String), name: '2026 A', rate: 0.583, sessions: 4 },
      { batchId: expect.any(String), name: '2026 B', rate: 1, sessions: 2 },
      { batchId: expect.any(String), name: '2026 C', rate: 0, sessions: 2 },
    ]);
    expect(attendance.low).toEqual([
      { id: s5.id, name: 'Farhan Synthetic', batch: '2026 C', rate: 0, sessions: 4 },
      { id: s2.id, name: 'Bela Synthetic', batch: '2026 A', rate: 0.25, sessions: 4 },
    ]);
    expect(attendance.lowTotal).toBe(2);
  });

  it('counts an invite marked as spam among those that did not get through (SES reports)', async () => {
    const invited = await app.inject(a.host, {
      method: 'POST',
      url: '/api/people',
      cookie: boss,
      payload: {
        name: 'Farah Synthetic',
        email: `${randomBytes(5).toString('hex')}@example.com`,
        role: 'student',
        urn: `URN-${randomBytes(3).toString('hex')}`,
        dateOfBirth: '2005-01-01',
      },
    });
    const id = invited.json<{ id: string }>().id;
    await inA(() =>
      db
        .updateTable('email_messages')
        .set({ status: 'complained' })
        .where('user_id', '=', id)
        .execute(),
    );
    const view = (
      await app.inject(a.host, { method: 'GET', url: '/api/dashboard', cookie: boss })
    ).json<Dashboard>();
    expect(view.people.inviteProblems).toBe(2);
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

const one = <T extends { id: string }>(q: { executeTakeFirstOrThrow(): Promise<T> }) =>
  q.executeTakeFirstOrThrow().then((r) => r.id);

// Review of 0B-s, round 1.
describe('the dashboard’s weeks, on a fixed clock', () => {
  it('puts a submission in the college’s own week, around midnight in India', async () => {
    const c = await newCollege();
    // Wednesday 9 Dec 2026, 11:30 in India. Monday 7 Dec begins at 18:30 UTC on Sunday 6 Dec.
    const now = new Date('2026-12-09T06:00:00Z');
    const pupil = await newPerson(c, 'student');
    await runWithTenant(c.id, async () => {
      // The dashboard counts only records that still exist, so each event has its record.
      const programmeId = await one(
        db
          .insertInto('programmes')
          .values({ name: 'BHM', code: 'BHM', duration_semesters: 8 })
          .returning('id'),
      );
      const batchId = await one(
        db
          .insertInto('batches')
          .values({
            programme_id: programmeId,
            name: '2026',
            start_year: 2026,
            course_ends_on: '2030-05-31',
          })
          .returning('id'),
      );
      const sessionId = await one(
        db
          .insertInto('activity_sessions')
          .values({
            kind: 'kitchen_lab',
            batch_id: batchId,
            scheduled_on: '2026-12-06',
            starts_at: new Date('2026-12-06T04:00:00Z'),
            created_by: pupil.id,
          })
          .returning('id'),
      );
      const dishIds = await Promise.all(
        ['D1', 'D2'].map((code) =>
          one(
            db
              .insertInto('dishes')
              .values({ code, name: `Jeera rice ${code}`, base_pax: 4 })
              .returning('id'),
          ),
        ),
      );
      for (const [sheet, at] of ['2026-12-06T18:00:00Z', '2026-12-06T19:00:00Z'].entries()) {
        const recordId = await one(
          db
            .insertInto('work_records')
            .values({
              session_id: sessionId,
              student_id: pupil.id,
              dish_id: dishIds[sheet] ?? '',
              sheet_no: sheet + 1,
              record_on: '2026-12-06',
              base_pax: 4,
              pax: 4,
              dish_name: 'Jeera rice',
              status: 'submitted',
              submitted_at: new Date(at),
            })
            .returning('id'),
        );
        await db
          .insertInto('status_events')
          .values({
            entity_type: 'work_record',
            entity_id: recordId,
            from_status: 'draft',
            to_status: 'submitted',
            at: new Date(at),
          })
          .execute();
      }
    });
    const { records } = await runWithTenant(c.id, () => dashboard(db, now));
    expect(records.weeks.slice(-2)).toEqual([
      { weekOf: '2026-11-30', submitted: 1 },
      { weekOf: '2026-12-07', submitted: 1 },
    ]);
    expect(records.submittedThisWeek).toBe(1);
  });
});

// Audit A61: a poster scan opens no window, so a practical in a lab with a poster is not held
// until its time is over; those not yet scanned are not absent yet.
describe('the dashboard while a lab’s poster is in use', () => {
  it('counts a practical only once its poster time is over, or once attendance is closed by hand', async () => {
    const c = await newCollege();
    const [here, notYet, teacher] = await Promise.all([
      newPerson(c, 'student'),
      newPerson(c, 'student'),
      newPerson(c, 'professor'),
    ]);
    // Wednesday 9 Dec 2026: the practical began at 09:00 in India and runs three hours.
    const starts = new Date('2026-12-09T03:30:00Z');
    const sessionId = await runWithTenant(c.id, async () => {
      const programmeId = await one(
        db
          .insertInto('programmes')
          .values({ name: 'BHM', code: 'BHM', duration_semesters: 8 })
          .returning('id'),
      );
      const batchId = await one(
        db
          .insertInto('batches')
          .values({
            programme_id: programmeId,
            name: '2026',
            start_year: 2026,
            course_ends_on: '2030-05-31',
          })
          .returning('id'),
      );
      await db
        .insertInto('batch_members')
        .values(
          [here, notYet].map((s) => ({
            batch_id: batchId,
            user_id: s.id,
            member_kind: 'student',
            joined_on: '2026-01-01',
          })),
        )
        .execute();
      const labId = await one(
        db
          .insertInto('labs')
          .values({ name: 'Kitchen 1', poster_code: randomBytes(16).toString('base64url') })
          .returning('id'),
      );
      const id = await one(
        db
          .insertInto('activity_sessions')
          .values({
            kind: 'kitchen_lab',
            batch_id: batchId,
            lab_id: labId,
            scheduled_on: '2026-12-09',
            starts_at: starts,
            upload_window_minutes: 180,
            created_by: teacher.id,
          })
          .returning('id'),
      );
      await db
        .insertInto('attendance_entries')
        .values({ session_id: id, student_id: here.id, status: 'present', method: 'poster' })
        .execute();
      return id;
    });
    const at = (iso: string) => runWithTenant(c.id, () => dashboard(db, new Date(iso)));
    // 09:10, one scan in: nobody is absent yet.
    const during = (await at('2026-12-09T03:40:00Z')).attendance;
    expect(during.rate).toBeNull();
    expect(during.lowTotal).toBe(0);
    // After its end, the student who never scanned was not there.
    const after = (await at('2026-12-09T07:00:00Z')).attendance;
    expect(after.rate).toBe(0.5);
    // Closed by the professor's hand: the poster no longer marks anyone, so it counts at once.
    await runWithTenant(c.id, () =>
      db
        .insertInto('attendance_windows')
        .values({
          session_id: sessionId,
          opened_by: teacher.id,
          opened_at: new Date('2026-12-09T03:35:00Z'),
          closes_at: new Date('2026-12-09T03:45:00Z'),
          closed_at: new Date('2026-12-09T03:38:00Z'),
          secret_encrypted: null,
        })
        .execute(),
    );
    expect((await at('2026-12-09T03:40:00Z')).attendance.rate).toBe(0.5);
  });
});
