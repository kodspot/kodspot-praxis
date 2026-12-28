// Retention at course end (PRIVACY.md section 7, Rule 8(2)): a student's records are kept until a
// year after their course ends; they are told 30 days before and again 48 hours before, by inbox
// and email, and erased no sooner than 30 days after the first warning and 48 hours after the
// second; not while their own request for their data is open. A course end moved later starts the
// warnings over. Staff and students without a batch are not touched. Import
// runs and ingredient requests go after a year. The nights are run with the clock moved.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
import { keyFor } from '@praxis/storage';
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
        // The default hold: every warning says that a locked copy stays (PRIVACY.md section 7).
        .where('body', 'like', '%kept for 365 days after that, then erased.')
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

/** What became of the person's warning emails: the worker's sending, which these tests stand in for. */
const emailed = (userId: string, status: 'sent' | 'failed') =>
  platformDb
    .updateTable('email_messages')
    .set({ status, ...(status === 'sent' ? { sent_at: new Date() } : {}) })
    .where('user_id', '=', userId)
    .where('status', '=', 'queued')
    .execute();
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

const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
/** A failed sign-in counter, its window started then (inside the college's context). */
const attempt = (started: Date) =>
  db
    .insertInto('auth_sign_in_attempts')
    .values({
      email_hash: randomBytes(32),
      window_started_at: started,
      window_failures: 1,
      consecutive_failures: 1,
    })
    .returning('email_hash')
    .executeTakeFirstOrThrow();

describe('retention at course end', () => {
  it('warns 30 days and 48 hours before, then erases no sooner than 48 hours after the second warning', async () => {
    const { student } = await studentOfBatch('2026-06-30');
    // Kept until a year after the course ended: 30 June 2027 (the college's setting, 365 days).
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 31 * DAY));
    expect((await told(student.id)).inbox).toEqual([]);
    await night(new Date(end - 30 * DAY));
    expect(await told(student.id)).toEqual({
      inbox: [expect.stringMatching(/will be erased on 30 June 2027/)],
      emails: ['retention_first'],
    });
    // The worker sends it (audit A87: the next step waits for that).
    await emailed(student.id, 'sent');
    // Once: the next night adds nothing.
    await night(new Date(end - 28 * DAY));
    expect((await told(student.id)).inbox).toHaveLength(1);
    await night(new Date(end - 1 * DAY));
    expect((await told(student.id)).inbox).toHaveLength(2);
    expect((await told(student.id)).emails).toContain('retention_last');
    expect(await statusOf(student.id)).toBe('active');
    // The worker sent the warnings (audit A87: an erasure waits for that).
    await emailed(student.id, 'sent');
    // The day comes, but the second warning was only a day ago: not yet.
    await night(new Date(end + DAY / 2));
    expect(await statusOf(student.id)).toBe('active');
    await night(new Date(end + 2 * DAY));
    expect(await statusOf(student.id)).toBe('erased');
    // Recorded as the system's act, in the audit log and the status history (review, 6 Dec 2026).
    const audit = await platformDb
      .selectFrom('audit_log')
      .select(['action', 'actor_kind'])
      .where('entity_id', '=', student.id)
      .where('action', '=', 'person.retention_due')
      .execute();
    expect(audit).toEqual([{ action: 'person.retention_due', actor_kind: 'system' }]);
    const history = await platformDb
      .selectFrom('status_events')
      .select(['to_status', 'reason'])
      .where('entity_id', '=', student.id)
      .where('to_status', '=', 'deletion_pending')
      .execute();
    expect(history).toEqual([
      { to_status: 'deletion_pending', reason: 'a year after the course ended' },
    ]);
    // The tombstone keeps no trace of the warnings either.
    expect(
      await platformDb
        .selectFrom('users')
        .select(['retention_stage', 'retention_warned_at'])
        .where('id', '=', student.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ retention_stage: 0, retention_warned_at: null });
  });

  it('erases only after the latest warning email was sent; a failed one moves the date 30 days past a new warning, and the principal hears how many (audit A87)', async () => {
    const principals = (
      await runWithTenant(a.id, () =>
        db
          .selectFrom('user_roles as r')
          .innerJoin('roles as k', 'k.id', 'r.role_id')
          .select('r.user_id')
          .where('k.key', '=', 'principal')
          .execute(),
      )
    ).map((p) => p.user_id);
    const failedNotes = () =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('notifications')
          .select(['body', 'link'])
          .where('user_id', 'in', principals)
          .where('body', 'like', '%could not be sent%')
          .execute(),
      );
    const before = (await failedNotes()).length;
    const { student } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 30 * DAY));
    await emailed(student.id, 'sent');
    await night(new Date(end - 1 * DAY));
    // The mail server was down all through the retries of the second warning.
    await emailed(student.id, 'failed');
    const due = end + 2 * DAY;
    await night(new Date(due));
    expect(await statusOf(student.id)).toBe('active');
    const inDays = (from: number, n: number) =>
      new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(
        from + n * DAY,
      );
    expect(await told(student.id)).toEqual({
      inbox: [
        expect.stringMatching(/30 June 2027/),
        expect.stringMatching(/1 July 2027/),
        `Your records will be erased on ${inDays(due, 30)}`,
      ],
      emails: ['retention_first', 'retention_last', 'retention_first'],
    });
    const notes = await failedNotes();
    expect(notes).toHaveLength(before + principals.length);
    expect(notes.at(-1)?.body).toMatch(/^1 student’s warning email could not be sent/);
    // Then the usual 48 hours' warning; one still being sent holds the erasure, without a new date.
    await emailed(student.id, 'sent');
    await night(new Date(due + 28 * DAY));
    expect((await told(student.id)).emails).toHaveLength(4);
    await night(new Date(due + 30 * DAY + 60_000));
    expect(await statusOf(student.id)).toBe('active');
    expect((await told(student.id)).emails).toHaveLength(4);
    await emailed(student.id, 'sent');
    await night(new Date(due + 30 * DAY + 2 * 60_000));
    expect(await statusOf(student.id)).toBe('erased');
  });

  it('gives the 30 days’ warning again when its email failed, before any 48 hours’ warning (review of A87)', async () => {
    const { student } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 30 * DAY));
    // The mail server was down all through the first warning's retries.
    await emailed(student.id, 'failed');
    await night(new Date(end - 1 * DAY));
    expect((await told(student.id)).emails).toEqual(['retention_first', 'retention_first']);
    await emailed(student.id, 'sent');
    // So 30 days' email notice still comes before the erasure: not two nights later.
    await night(new Date(end + 2 * DAY));
    expect(await statusOf(student.id)).toBe('active');
    expect((await told(student.id)).emails).toHaveLength(2);
  });

  it('erases after a second round of warnings when no email can be delivered, the app’s own warnings standing (Kishan, 28 Dec 2026)', async () => {
    const { student } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 30 * DAY));
    await emailed(student.id, 'failed');
    // The second round: 30 days from the new warning.
    const again = end - 1 * DAY;
    await night(new Date(again));
    await emailed(student.id, 'failed');
    await night(new Date(again + 27 * DAY));
    expect((await told(student.id)).emails).toHaveLength(2);
    await night(new Date(again + 28 * DAY));
    await emailed(student.id, 'failed');
    expect(await statusOf(student.id)).toBe('active');
    // Each warning is in the app, the last of them 48 hours before.
    const seen = await told(student.id);
    expect(seen.emails).toEqual(['retention_first', 'retention_first', 'retention_last']);
    expect(seen.inbox).toHaveLength(3);
    await night(new Date(again + 29 * DAY));
    expect(await statusOf(student.id)).toBe('active');
    await night(new Date(again + 30 * DAY + 60_000));
    expect(await statusOf(student.id)).toBe('erased');
  });

  it('does not count a warning given for an earlier course end as a round (review of Phase 26)', async () => {
    const { student, batchId } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 30 * DAY));
    await emailed(student.id, 'failed');
    // The course end was typed wrong: fifteen days later, so the warnings start over.
    await runWithTenant(a.id, () =>
      db
        .updateTable('batches')
        .set({ course_ends_on: '2026-07-15' })
        .where('id', '=', batchId)
        .execute(),
    );
    await night(new Date(end - 25 * DAY));
    const moved = end + 15 * DAY;
    await night(new Date(moved - 30 * DAY));
    await emailed(student.id, 'failed');
    // The first round for this date failed: a second one is due, not the last warning.
    await night(new Date(moved - 1 * DAY));
    expect((await told(student.id)).emails).toEqual([
      'retention_first',
      'retention_first',
      'retention_first',
    ]);
    await night(new Date(moved + 2 * DAY));
    expect(await statusOf(student.id)).toBe('active');
  });

  it('counts a warning email still waiting days after it was made as not sent, and warns again (review of A87)', async () => {
    const { student } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 30 * DAY));
    await emailed(student.id, 'sent');
    await night(new Date(end - 1 * DAY));
    // Its job was lost: the second warning's email stays queued.
    await night(new Date(end + 2 * DAY));
    expect(await statusOf(student.id)).toBe('active');
    expect((await told(student.id)).emails).toHaveLength(2);
    await night(new Date(end + 4 * DAY));
    expect(await statusOf(student.id)).toBe('active');
    expect((await told(student.id)).emails).toEqual([
      'retention_first',
      'retention_last',
      'retention_first',
    ]);
  });

  it('counts the 48 hours from when the warning email went, not from when it was asked for (review of A87)', async () => {
    const { student } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 30 * DAY));
    await emailed(student.id, 'sent');
    await night(new Date(end - 1 * DAY));
    // The queue stood still for a day and a half.
    await platformDb
      .updateTable('email_messages')
      .set({ status: 'sent', sent_at: new Date(end + 0.5 * DAY) })
      .where('user_id', '=', student.id)
      .where('status', '=', 'queued')
      .execute();
    await night(new Date(end + 1 * DAY + 60_000));
    expect(await statusOf(student.id)).toBe('active');
    await night(new Date(end + 3 * DAY));
    expect(await statusOf(student.id)).toBe('erased');
  });

  it('tells the principal, once, how many students of the college were warned (audit A1)', async () => {
    const principals = await runWithTenant(a.id, () =>
      db
        .selectFrom('user_roles as r')
        .innerJoin('roles as k', 'k.id', 'r.role_id')
        .select('r.user_id')
        .where('k.key', '=', 'principal')
        .execute(),
    );
    const staffNotes = () =>
      runWithTenant(
        a.id,
        async () =>
          await db
            .selectFrom('notifications')
            .select(['title', 'body', 'link'])
            .where(
              'user_id',
              'in',
              principals.map((p) => p.user_id),
            )
            .where('type', '=', 'retention_warning')
            .orderBy('id')
            .execute(),
      );
    const before = (await staffNotes()).length;
    const { student } = await studentOfBatch('2025-01-31');
    const now = Date.now();
    await night(new Date(now));
    expect((await told(student.id)).inbox).toHaveLength(1);
    const notes = await staffNotes();
    expect(notes).toHaveLength(before + principals.length);
    expect(notes.at(-1)).toMatchObject({
      link: '/academic',
      body: expect.stringMatching(/^1 student was told tonight/),
    });
    // Never a student's name, and once: the next night tells no one again.
    const name = await runWithTenant(
      a.id,
      async () =>
        (
          await db
            .selectFrom('users')
            .select('name')
            .where('id', '=', student.id)
            .executeTakeFirstOrThrow()
        ).name,
    );
    expect(notes.at(-1)?.body).not.toContain(name);
    expect(notes.at(-1)?.body).not.toContain(student.email);
    await night(new Date(now + DAY));
    expect(await staffNotes()).toHaveLength(before + principals.length);
  });

  it('gives 30 days of notice however late it starts, with both warnings (review, 6 Dec 2026)', async () => {
    // Already past its date when retention first sees it (a mistyped course end, say).
    const { student } = await studentOfBatch('2025-01-31');
    const now = Date.now();
    await night(new Date(now));
    const inDays = (n: number) =>
      new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(
        now + n * DAY,
      );
    expect(await told(student.id)).toEqual({
      inbox: [`Your records will be erased on ${inDays(30)}`],
      emails: ['retention_first'],
    });
    await emailed(student.id, 'sent');
    // Not a few days later: the second warning comes 28 days on, the erasure 30 days on.
    await night(new Date(now + DAY));
    await night(new Date(now + 20 * DAY));
    expect((await told(student.id)).inbox).toHaveLength(1);
    await night(new Date(now + 28 * DAY));
    expect((await told(student.id)).inbox).toHaveLength(2);
    await emailed(student.id, 'sent');
    await night(new Date(now + 29 * DAY));
    expect(await statusOf(student.id)).toBe('active');
    await night(new Date(now + 30 * DAY + 60_000));
    expect(await statusOf(student.id)).toBe('erased');
  });

  it('waits while the student’s own request for their data is unanswered or its bundle not yet taken (review, 6 Dec 2026)', async () => {
    const { student } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 29 * DAY));
    await emailed(student.id, 'sent');
    await night(new Date(end - 1 * DAY));
    await emailed(student.id, 'sent');
    // They asked for their data, as the warning tells them to.
    const asked = await runWithTenant(a.id, () =>
      db
        .insertInto('rights_requests')
        .values({
          user_id: student.id,
          raised_by: student.id,
          type: 'access',
          details: 'Please send me a copy of my data.',
          due_at: new Date(end + 89 * DAY),
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await night(new Date(end + 2 * DAY));
    expect(await statusOf(student.id)).toBe('active');
    // Answered, with its bundle made and not yet downloaded: still waiting.
    const mediaId = uuidv7();
    const key = keyFor('data_export', a.id, mediaId, 'bundle');
    await app.storage.put(key, Buffer.from('bundle'));
    await runWithTenant(a.id, () =>
      db
        .insertInto('media')
        .values({
          id: mediaId,
          kind: 'data_export',
          owner_user_id: student.id,
          entity_type: 'rights_request',
          entity_id: asked.id,
          object_key: key,
          content_type: 'application/zip',
          byte_size: 6,
          status: 'ready',
          delete_after: new Date(end + 5 * DAY),
        })
        .execute(),
    );
    await platformDb
      .updateTable('rights_requests')
      .set({
        status: 'resolved',
        resolution: 'Sent the copy.',
        resolved_at: new Date(),
        bundle_status: 'ready',
        bundle_media_id: mediaId,
        bundle_expires_at: new Date(end + 5 * DAY),
      })
      .where('id', '=', asked.id)
      .execute();
    await night(new Date(end + 3 * DAY));
    expect(await statusOf(student.id)).toBe('active');
    // Once the bundle's days are over, the erasure goes ahead.
    await night(new Date(end + 6 * DAY));
    expect(await statusOf(student.id)).toBe('erased');
  });

  it('waits up to 30 days when their bundle could not be made, though the request was answered (review of A35)', async () => {
    const { student } = await studentOfBatch('2026-06-30');
    const end = Date.parse('2027-06-30T00:00:00Z');
    await night(new Date(end - 29 * DAY));
    await emailed(student.id, 'sent');
    await night(new Date(end - 1 * DAY));
    await emailed(student.id, 'sent');
    await runWithTenant(a.id, () =>
      db
        .insertInto('rights_requests')
        .values({
          user_id: student.id,
          raised_by: student.id,
          type: 'access',
          details: 'Please send me a copy of my data.',
          due_at: new Date(end + 89 * DAY),
          status: 'resolved',
          resolution: 'Sent the copy.',
          resolved_at: new Date(end),
          bundle_status: 'failed',
          updated_at: new Date(end),
        })
        .execute(),
    );
    await night(new Date(end + 3 * DAY));
    expect(await statusOf(student.id)).toBe('active');
    await night(new Date(end + 31 * DAY));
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

  it('clears the date of birth at 18, and keeps notices, announcements, AI use and failed sign-ins no longer than DATA_MODEL says (review, 6 Dec 2026)', async () => {
    const adult = await newPerson(a, 'student');
    const minor = await newPerson(a, 'student');
    const ids = await runWithTenant(a.id, async () => {
      await db
        .updateTable('users')
        .set({ date_of_birth: '2007-01-01' })
        .where('id', '=', adult.id)
        .execute();
      await db
        .updateTable('users')
        .set({ date_of_birth: '2015-01-01' })
        .where('id', '=', minor.id)
        .execute();
      const announcement = (made: Date) =>
        db
          .insertInto('announcements')
          .values({
            author_id: adult.id,
            title: 'Notice',
            body: 'Text',
            audience_type: 'everyone',
            published_at: made,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
      const notification = (made: Date, source?: string) =>
        db
          .insertInto('notifications')
          .values({
            user_id: adult.id,
            type: source ? 'announcement' : 'record_reviewed',
            title: 'Notice',
            created_at: made,
            source_announcement_id: source ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
      const usage = (made: Date) =>
        db
          .insertInto('ai_usage')
          .values({
            user_id: adult.id,
            feature: 'improve_method',
            model: 'test',
            input_hash: randomBytes(32),
            created_at: made,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
      const oldAnnouncement = await announcement(daysAgo(400));
      return {
        oldAnnouncement: oldAnnouncement.id,
        newAnnouncement: (await announcement(new Date())).id,
        oldNotification: (await notification(daysAgo(400), oldAnnouncement.id)).id,
        newNotification: (await notification(new Date())).id,
        oldUsage: (await usage(daysAgo(400))).id,
        newUsage: (await usage(daysAgo(300))).id,
        oldAttempt: (await attempt(daysAgo(2))).email_hash,
        newAttempt: (await attempt(new Date())).email_hash,
      };
    });
    await night(new Date());
    const count = (table: 'announcements' | 'notifications' | 'ai_usage', id: string) =>
      runWithTenant(a.id, async () =>
        Number(
          (
            await db
              .selectFrom(table)
              .select((eb) => eb.fn.countAll().as('n'))
              .where('id', '=', id)
              .executeTakeFirstOrThrow()
          ).n,
        ),
      );
    const attempts = (hash: Buffer) =>
      runWithTenant(a.id, async () =>
        Number(
          (
            await db
              .selectFrom('auth_sign_in_attempts')
              .select((eb) => eb.fn.countAll().as('n'))
              .where('email_hash', '=', hash)
              .executeTakeFirstOrThrow()
          ).n,
        ),
      );
    const born = (id: string) =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('users')
          .select('date_of_birth')
          .where('id', '=', id)
          .executeTakeFirstOrThrow(),
      );
    expect((await born(adult.id)).date_of_birth).toBeNull();
    expect((await born(minor.id)).date_of_birth).not.toBeNull();
    expect(await count('announcements', ids.oldAnnouncement)).toBe(0);
    expect(await count('announcements', ids.newAnnouncement)).toBe(1);
    expect(await count('notifications', ids.oldNotification)).toBe(0);
    expect(await count('notifications', ids.newNotification)).toBe(1);
    expect(await count('ai_usage', ids.oldUsage)).toBe(0);
    expect(await count('ai_usage', ids.newUsage)).toBe(1);
    expect(await attempts(ids.oldAttempt)).toBe(0);
    expect(await attempts(ids.newAttempt)).toBe(1);
  });
});
