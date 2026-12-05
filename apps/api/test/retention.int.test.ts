// Retention at course end (PRIVACY.md section 7, Rule 8(2)): a student's records are kept until a
// year after their course ends; they are told 30 days before and again at least 48 hours before,
// by inbox and email, and erased no sooner than 48 hours after the second warning. A course end
// moved later starts the warnings over. Staff and students without a batch are not touched. Import
// runs and ingredient requests go after a year. The nights are run with the clock moved.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runRetention } from '../../worker/src/erasure.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  platformDb,
  startApp,
  strongSession,
  type College,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let boss: string;
let programmeId = '';

const DAY = 86_400_000;
const tag = () => randomBytes(4).toString('hex');
const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie: boss, ...(payload ? { payload } : {}) });

/**
 * A batch whose course ended on `endsOn`, with a student in it. Made in the database, not through
 * the principal's session: a night with the clock moved a year on ends that session.
 */
async function studentOfBatch(endsOn: string) {
  const student = await newPerson(a, 'student');
  const batchId = await runWithTenant(a.id, async () => {
    const batch = await db
      .insertInto('batches')
      .values({
        programme_id: programmeId,
        name: `Batch ${tag()}`,
        start_year: 2023,
        course_ends_on: endsOn,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('batch_members')
      .values({ batch_id: batch.id, user_id: student.id, member_kind: 'student' })
      .execute();
    return batch.id;
  });
  return { student, batchId };
}

const night = (at: Date) =>
  runWithTenant(a.id, () => runRetention({ db, storage: app.storage, queue: app.queue }, at));
const told = (userId: string) =>
  runWithTenant(a.id, async () => ({
    inbox: (
      await db
        .selectFrom('notifications')
        .select('title')
        .where('user_id', '=', userId)
        .where('type', '=', 'retention_warning')
        .orderBy('id')
        .execute()
    ).map((n) => n.title),
    emails: (
      await db
        .selectFrom('email_messages')
        .select('template')
        .where('user_id', '=', userId)
        .orderBy('id')
        .execute()
    ).map((e) => e.template),
  }));
const statusOf = async (id: string) =>
  (
    await platformDb
      .selectFrom('users')
      .select('status')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).status;

/** How many rows with this id are left. */
const left = async (table: 'import_runs' | 'ingredient_requests', id: string) =>
  (await platformDb.selectFrom(table).select('id').where('id', '=', id).execute()).length;

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  boss = await strongSession(app, a, await newPerson(a, 'principal'));
  programmeId = (
    await call('POST', '/api/academic/programmes', {
      name: 'Hotel management',
      code: `R-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('retention at course end', () => {
  it('warns 30 days and 48 hours before, then erases no sooner than 48 hours after the second warning', async () => {
    const { student } = await studentOfBatch('2026-06-30');
    // Kept until a year after the course ended: 30 June 2027 (the college's setting, 365 days).
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 31 * DAY));
    expect((await told(student.id)).inbox).toEqual([]);
    await night(new Date(end - 29 * DAY));
    expect(await told(student.id)).toEqual({
      inbox: [expect.stringMatching(/will be erased on 30 June 2027/)],
      emails: ['retention_first'],
    });
    // Once: the next night adds nothing.
    await night(new Date(end - 28 * DAY));
    expect((await told(student.id)).inbox).toHaveLength(1);
    await night(new Date(end - 1 * DAY));
    expect((await told(student.id)).inbox).toHaveLength(2);
    expect((await told(student.id)).emails).toContain('retention_last');
    expect(await statusOf(student.id)).toBe('active');
    // The day comes, but the second warning was only a day ago: not yet.
    await night(new Date(end + DAY / 2));
    expect(await statusOf(student.id)).toBe('active');
    await night(new Date(end + 2 * DAY));
    expect(await statusOf(student.id)).toBe('erased');
  });

  it('never erases without both warnings, however late it starts', async () => {
    // Already past its date when retention first sees it.
    const { student } = await studentOfBatch('2025-01-31');
    const now = Date.now();
    await night(new Date(now));
    expect((await told(student.id)).emails).toEqual(['retention_first']);
    expect(await statusOf(student.id)).toBe('active');
    await night(new Date(now + DAY));
    expect((await told(student.id)).inbox).toHaveLength(2);
    expect((await told(student.id)).emails).toContain('retention_last');
    expect(await statusOf(student.id)).toBe('active');
    await night(new Date(now + 3 * DAY + 60_000));
    expect(await statusOf(student.id)).toBe('erased');
  });

  it('starts the warnings over when the course end moves later', async () => {
    const { student, batchId } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 29 * DAY));
    expect((await told(student.id)).emails).toEqual(['retention_first']);
    await platformDb
      .updateTable('batches')
      .set({ course_ends_on: '2027-06-30' })
      .where('id', '=', batchId)
      .execute();
    await night(new Date(end - 1 * DAY));
    // A year later now: no second warning, and the first will be given again in time.
    expect((await told(student.id)).inbox).toHaveLength(1);
    const stage = await platformDb
      .selectFrom('users')
      .select('retention_stage')
      .where('id', '=', student.id)
      .executeTakeFirstOrThrow();
    expect(stage.retention_stage).toBe(0);
  });

  it('leaves staff, and students without a batch, alone', async () => {
    const { batchId } = await studentOfBatch('2024-06-30');
    const professor = await newPerson(a, 'professor');
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({ batch_id: batchId, user_id: professor.id, member_kind: 'faculty' })
        .execute(),
    );
    const loner = await newPerson(a, 'student');
    for (const days of [0, 1, 3]) await night(new Date(Date.now() + days * DAY));
    expect(await told(professor.id)).toEqual({ inbox: [], emails: [] });
    expect(await told(loner.id)).toEqual({ inbox: [], emails: [] });
    expect(await statusOf(professor.id)).toBe('active');
  });

  it('deletes import runs and settled ingredient requests after a year', async () => {
    const student = await newPerson(a, 'student');
    const old = new Date(Date.now() - 400 * DAY);
    const request = (name: string, extra: object) =>
      db
        .insertInto('ingredient_requests')
        .values({ requested_by: student.id, name, normalized_name: name.toLowerCase(), ...extra })
        .returning('id')
        .executeTakeFirstOrThrow();
    const { run, settled, open, fresh } = await runWithTenant(a.id, async () => {
      const principalId = (
        await db
          .selectFrom('users')
          .select('id')
          .where('status', '=', 'active')
          .limit(1)
          .executeTakeFirstOrThrow()
      ).id;
      const made = await db
        .insertInto('import_runs')
        .values({
          kind: 'catalogue',
          file_sha256: Buffer.alloc(32, 1),
          status: 'done',
          started_by: principalId,
          created_at: old,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return {
        run: made.id,
        settled: (
          await request(`Settled ${tag()}`, {
            status: 'rejected',
            resolved_at: old,
            created_at: old,
          })
        ).id,
        open: (await request(`Open ${tag()}`, { created_at: old })).id,
        fresh: (await request(`Fresh ${tag()}`, {})).id,
      };
    });
    await night(new Date());
    expect(await left('import_runs', run)).toBe(0);
    expect(await left('ingredient_requests', settled)).toBe(0);
    // Open a year and used by no record: gone too. A new one stays.
    expect(await left('ingredient_requests', open)).toBe(0);
    expect(await left('ingredient_requests', fresh)).toBe(1);
  });
});
