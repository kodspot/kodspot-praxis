// Review and marking (J7): the queue of the batches a professor teaches, a review with a rating,
// marks, feedback and a sign-off, what students may see of it, changes after sign-off, returns for
// correction, and the inbox that tells the student.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../src/modules/sessions.ts';
import {
  closeDbs,
  db,
  newCollege,
  platformDb,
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
let teacher: string;
let otherTeacher: string;
let pupil: string;
let classmate: string;
let student: Person;
let professor: Person;
let dish = '';
let batchId = '';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');

/** A record of the student's, in a session of its own, written and submitted. */
async function submitted(cookie = pupil): Promise<string> {
  const sessionId = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  // Inside the photo window whatever the time of day, so the work is on time.
  await call('POST', `/api/sessions/${sessionId}/upload-window`, boss, { minutes: 240 });
  const id = (await call('POST', '/api/records', cookie, { sessionId, dishId: dish })).json<{
    id: string;
  }>().id;
  await call('PATCH', `/api/records/${id}`, cookie, { method: 'Rinse, cook, temper.' });
  const done = await call('POST', `/api/records/${id}/submit`, cookie);
  if (done.statusCode !== 200) throw new Error(`submit failed: ${done.body}`);
  return id;
}

const setting = (key: string, value: unknown) =>
  runWithTenant(a.id, () =>
    db
      .insertInto('tenant_settings')
      .values({ key, value: JSON.stringify(value) })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'key']).doUpdateSet({ value: JSON.stringify(value) }),
      )
      .execute(),
  );
const signOff = (id: string) =>
  call('POST', `/api/records/${id}/review/sign-off`, teacher, { rating: 3, feedback: 'Done' });
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
/** Sets when the professor's sessions last passed a passkey or code check. */
const age = (at: Date) =>
  platformDb
    .updateTable('auth_sessions')
    .set({ last_strong_auth_at: at })
    .where('user_id', '=', professor.id)
    .execute();
const clear = (...keys: string[]) =>
  runWithTenant(a.id, () => db.deleteFrom('tenant_settings').where('key', 'in', keys).execute());

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, prof, other, mine, peer] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
  ]);
  student = mine;
  professor = prof;
  [boss, teacher, otherTeacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
    strongSession(app, a, other),
  ]);
  [pupil, classmate] = await Promise.all([
    signIn(app, a, mine).then((s) => s.cookie),
    signIn(app, a, peer).then((s) => s.cookie),
  ]);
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
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `D-${tag()}`,
      name: `Khichdi ${tag()}`,
      basePax: 4,
      lines: [{ ingredientId: rice, quantity: 200, unitId: grams }],
    })
  ).json<{ id: string }>().id;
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
  batchId = await batch('A');
  const otherBatch = await batch('B');
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: prof.id });
  await call('POST', `/api/academic/batches/${otherBatch}/faculty`, boss, { userId: other.id });
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values([
        { batch_id: batchId, user_id: mine.id, member_kind: 'student' },
        { batch_id: batchId, user_id: peer.id, member_kind: 'student' },
      ])
      .execute(),
  );
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J7: review and marking', () => {
  it('lists submitted records of the batches the professor teaches, filterable (J7.1)', async () => {
    const mine = await submitted(pupil);
    const theirs = await submitted(classmate);
    const queue = (await call('GET', '/api/reviews', teacher)).json<{
      items: { id: string; studentId: string }[];
      marking: { enabled: boolean; marksMax: number };
    }>();
    const ids = queue.items.map((i) => i.id);
    expect(ids).toContain(mine);
    expect(ids).toContain(theirs);
    expect(queue.marking).toEqual({ enabled: true, marksMax: 10 });
    const filtered = (await call('GET', `/api/reviews?studentId=${student.id}`, teacher)).json<{
      items: { studentId: string }[];
    }>();
    expect(filtered.items.length).toBeGreaterThan(0);
    expect(filtered.items.every((i) => i.studentId === student.id)).toBe(true);
    const filters = (await call('GET', '/api/reviews/filters', teacher)).json<{
      capped: boolean;
      students: { id: string }[];
      dishes: { id: string }[];
      sessions: { id: string }[];
    }>();
    expect(filters.students.map((s) => s.id)).toContain(student.id);
    expect(filters.dishes.map((d) => d.id)).toContain(dish);
    expect(filters.capped).toBe(false);
    // A professor of another batch sees none of them.
    const other = (await call('GET', '/api/reviews', otherTeacher)).json<{
      items: { id: string }[];
    }>();
    expect(other.items.map((i) => i.id)).not.toContain(mine);
  });

  it('signs a review off: the record is reviewed and the student is told (J7.2)', async () => {
    const id = await submitted();
    const saved = await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
      rating: 4,
      marksAwarded: 8.5,
      feedback: 'Good tempering; season earlier.',
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json<Record<string, unknown>>()).toMatchObject({
      status: 'signed_off',
      rating: 4,
      marksAwarded: 8.5,
      marksMax: 10,
    });
    const record = (await call('GET', `/api/records/${id}`, pupil)).json<{
      status: string;
      review: Record<string, unknown>;
    }>();
    expect(record.status).toBe('reviewed');
    expect(record.review).toMatchObject({
      rating: 4,
      marksAwarded: 8.5,
      feedback: 'Good tempering; season earlier.',
    });
    expect(record.review.signoffName).toBe('Synthetic Person');
    const inbox = (await call('GET', '/api/notifications', pupil)).json<{
      items: { id: string; type: string; link: string }[];
      unread: number;
    }>();
    const told = inbox.items.find((n) => n.link === `/records/${id}`);
    expect(told?.type).toBe('record_reviewed');
    expect(inbox.unread).toBeGreaterThan(0);
    // Read once, it stays read; nobody else's inbox has it.
    expect(
      (await call('POST', `/api/notifications/${told?.id}/read`, pupil)).json<
        Record<string, unknown>
      >().ok,
    ).toBe(true);
    expect(
      (await call('POST', `/api/notifications/${told?.id}/read`, classmate)).json<
        Record<string, unknown>
      >().ok,
    ).toBe(false);
    const status = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events')
        .select(['from_status', 'to_status'])
        .where('entity_id', '=', id)
        .orderBy('at', 'desc')
        .executeTakeFirstOrThrow(),
    );
    expect(status).toEqual({ from_status: 'submitted', to_status: 'reviewed' });
    const reviewStatus = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events as e')
        .innerJoin('assessments as s', 's.id', 'e.entity_id')
        .select(['e.from_status', 'e.to_status'])
        .where('e.entity_type', '=', 'assessment')
        .where('s.record_id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(reviewStatus).toEqual({ from_status: null, to_status: 'signed_off' });
  });

  it('keeps a draft review to the professor until it is signed off', async () => {
    const id = await submitted();
    await call('PUT', `/api/records/${id}/review`, teacher, { rating: 2, feedback: 'Draft' });
    const record = (await call('GET', `/api/records/${id}`, pupil)).json<{
      status: string;
      review: unknown;
    }>();
    expect(record.status).toBe('submitted');
    expect(record.review).toBeNull();
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['actor_id', 'after'])
        .where('action', '=', 'review.draft_saved')
        .where('entity_id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(audit.actor_id).toBe(professor.id);
    expect(audit.after).toMatchObject({ rating: 2, feedback: 'Draft' });
  });

  it('leaves hidden ratings and marks out of the student’s answers (J7.3)', async () => {
    await setting('marking.show_rating', false);
    await setting('marking.show_marks', false);
    try {
      const id = await submitted();
      await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
        rating: 5,
        marksAwarded: 9,
        feedback: 'Neat.',
      });
      const response = await call('GET', `/api/records/${id}`, pupil);
      const review = response.json<{ review: Record<string, unknown> }>().review;
      expect(review.feedback).toBe('Neat.');
      expect(Object.keys(review)).not.toContain('rating');
      expect(Object.keys(review)).not.toContain('marksAwarded');
      expect(Object.keys(review)).not.toContain('marksMax');
      expect(response.body).not.toContain('"rating"');
      // The professor still sees them.
      const staff = (await call('GET', `/api/records/${id}`, teacher)).json<{
        review: Record<string, unknown>;
      }>();
      expect(staff.review).toMatchObject({ rating: 5, marksAwarded: 9 });
    } finally {
      await clear('marking.show_rating', 'marking.show_marks');
    }
  });

  it('takes feedback and sign-off only while marking is off (J7.4)', async () => {
    await setting('marking.enabled', false);
    try {
      const id = await submitted();
      const refused = await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
        rating: 3,
        feedback: 'Fine',
      });
      expect(refused.statusCode).toBe(400);
      const ok = await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
        feedback: 'Fine',
      });
      expect(ok.statusCode).toBe(200);
      const review = (await call('GET', `/api/records/${id}`, pupil)).json<{
        review: Record<string, unknown>;
      }>().review;
      expect(Object.keys(review)).not.toContain('rating');
    } finally {
      await clear('marking.enabled');
    }
  });

  it('signs off no marks a draft holds from before marking was switched off (J7.4)', async () => {
    const id = await submitted();
    await call('PUT', `/api/records/${id}/review`, teacher, {
      rating: 2,
      marksAwarded: 4,
      feedback: 'Draft',
    });
    await setting('marking.enabled', false);
    try {
      // Saved as a draft again, its marks wait; signed off, whoever signs never saw them.
      await call('PUT', `/api/records/${id}/review`, teacher, { feedback: 'Still a draft' });
      const stored = () =>
        runWithTenant(a.id, () =>
          db
            .selectFrom('assessments')
            .select(['rating', 'marks_awarded', 'marks_max'])
            .where('record_id', '=', id)
            .executeTakeFirstOrThrow(),
        );
      expect((await stored()).rating).toBe(2);
      expect(
        (await call('POST', `/api/records/${id}/review/sign-off`, teacher, { feedback: 'Fine' }))
          .statusCode,
      ).toBe(200);
      expect(await stored()).toEqual({ rating: null, marks_awarded: null, marks_max: null });
    } finally {
      await clear('marking.enabled');
    }
  });

  it('refuses marks over the college’s maximum', async () => {
    const id = await submitted();
    const over = await call('PUT', `/api/records/${id}/review`, teacher, { marksAwarded: 11 });
    expect(over.statusCode).toBe(400);
  });

  it('changes a signed-off review only with a fresh check and a reason, audited (J7.5)', async () => {
    const id = await submitted();
    await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
      rating: 3,
      marksAwarded: 6,
      feedback: 'OK',
    });
    // Signed off: the ordinary save refuses.
    expect(
      (await call('PUT', `/api/records/${id}/review`, teacher, { rating: 4, feedback: 'OK' }))
        .statusCode,
    ).toBe(409);
    // Without a reason: refused.
    expect(
      (
        await call('POST', `/api/records/${id}/review/amend`, teacher, {
          rating: 4,
          marksAwarded: 7,
          feedback: 'OK',
        })
      ).statusCode,
    ).toBe(400);
    // With a reason but an old check: a fresh one is asked for.
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', professor.id)
      .execute();
    const stale = await call('POST', `/api/records/${id}/review/amend`, teacher, {
      rating: 4,
      marksAwarded: 7,
      feedback: 'OK',
      reason: 'Missed the garnish',
    });
    expect(stale.json<{ error: string }>().error).toBe('recent_check_required');
    // A fresh passkey or code check (as the re-check sheet does) renews the session.
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date() })
      .where('user_id', '=', professor.id)
      .execute();
    const changed = await call('POST', `/api/records/${id}/review/amend`, teacher, {
      rating: 4,
      marksAwarded: 7,
      feedback: 'OK',
      reason: 'Missed the garnish',
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json<Record<string, unknown>>()).toMatchObject({
      rating: 4,
      marksAwarded: 7,
      version: 2,
    });
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('action', '=', 'review.changed')
        .where('entity_id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(audit.before).toMatchObject({ rating: 3, marksAwarded: 6 });
    expect(audit.after).toMatchObject({ rating: 4, marksAwarded: 7, reason: 'Missed the garnish' });
    // Values only: the professor's name is not in the log, which is never cleaned.
    expect(JSON.stringify(audit)).not.toContain('Synthetic Person');
  });

  it('keeps the scale a review was marked on, and its marks while marking is off (audit A9)', async () => {
    const id = await submitted();
    const draft = await call('PUT', `/api/records/${id}/review`, teacher, {
      rating: 4,
      marksAwarded: 8,
      feedback: 'Draft',
    });
    expect(draft.json<Record<string, unknown>>()).toMatchObject({ marksMax: 10 });
    await setting('marking.marks_max', 5);
    try {
      // The draft was marked out of 10: saved again, it stays so, though the college now marks of 5.
      const again = await call('PUT', `/api/records/${id}/review`, teacher, {
        rating: 4,
        marksAwarded: 8,
        feedback: 'Draft, read again',
      });
      expect(again.statusCode).toBe(200);
      expect(again.json<Record<string, unknown>>()).toMatchObject({
        marksAwarded: 8,
        marksMax: 10,
      });
      const signed = await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
        rating: 4,
        marksAwarded: 8,
        feedback: 'Good.',
      });
      expect(signed.json<Record<string, unknown>>()).toMatchObject({ marksMax: 10 });
      await setting('marking.marks_max', 20);
      // A typo fixed in the feedback leaves 8 of 10, not 8 of 20.
      const fixed = await call('POST', `/api/records/${id}/review/amend`, teacher, {
        rating: 4,
        marksAwarded: 8,
        feedback: 'Good!',
        reason: 'Fixed a typo',
      });
      expect(fixed.statusCode).toBe(200);
      expect(fixed.json<Record<string, unknown>>()).toMatchObject({
        marksAwarded: 8,
        marksMax: 10,
      });
      // Still held to the scale it was marked on.
      const over = await call('POST', `/api/records/${id}/review/amend`, teacher, {
        rating: 4,
        marksAwarded: 12,
        feedback: 'Good!',
        reason: 'Raised',
      });
      expect(over.statusCode).toBe(400);
      // Marking turned off: a change of feedback keeps the rating and the marks it had.
      await setting('marking.enabled', false);
      const off = await call('POST', `/api/records/${id}/review/amend`, teacher, {
        feedback: 'Good, well plated.',
        reason: 'Added a word',
      });
      expect(off.statusCode).toBe(200);
      expect(off.json<Record<string, unknown>>()).toMatchObject({
        rating: 4,
        marksAwarded: 8,
        marksMax: 10,
        feedback: 'Good, well plated.',
      });
    } finally {
      await clear('marking.marks_max', 'marking.enabled');
    }
  });

  it('refuses a review saved or changed from an older copy of it (audit A25)', async () => {
    const id = await submitted();
    const first = await call('PUT', `/api/records/${id}/review`, teacher, {
      rating: 3,
      feedback: 'First look',
      version: null,
    });
    expect(first.json<{ version: number }>().version).toBe(1);
    // A second professor whose screen showed no review yet does not overwrite the draft.
    const blind = await call('PUT', `/api/records/${id}/review`, teacher, {
      rating: 2,
      feedback: 'Mine',
      version: null,
    });
    expect(blind.statusCode).toBe(409);
    expect(blind.json<{ error: string }>().error).toBe('stale');
    const second = await call('PUT', `/api/records/${id}/review`, teacher, {
      rating: 4,
      feedback: 'Second look',
      version: 1,
    });
    expect(second.json<{ version: number }>().version).toBe(2);
    expect(
      (
        await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
          rating: 4,
          feedback: 'Old copy',
          version: 1,
        })
      ).statusCode,
    ).toBe(409);
    const signed = await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
      rating: 4,
      marksAwarded: 7,
      feedback: 'Signed',
      version: 2,
    });
    expect(signed.json<{ version: number }>().version).toBe(3);
    const amended = await call('POST', `/api/records/${id}/review/amend`, teacher, {
      rating: 4,
      marksAwarded: 8,
      feedback: 'Signed',
      reason: 'Recounted',
      version: 3,
    });
    expect(amended.json<{ version: number }>().version).toBe(4);
    // A change written against 7 marks, from a panel opened before the change to 8: refused.
    const late = await call('POST', `/api/records/${id}/review/amend`, teacher, {
      rating: 4,
      marksAwarded: 6,
      feedback: 'Signed',
      reason: 'Too generous at 7',
      version: 3,
    });
    expect(late.statusCode).toBe(409);
    expect(late.json<{ error: string }>().error).toBe('stale');
    const kept = (await call('GET', `/api/records/${id}/review`, teacher)).json<{
      review: { marksAwarded: number };
    }>();
    expect(kept.review.marksAwarded).toBe(8);
  });

  it('asks for a check when marking starts, not again while marking, and again after a pause', async () => {
    const [first, second, third, fourth] = await Promise.all([
      submitted(),
      submitted(),
      submitted(),
      submitted(),
    ]);
    // Checked 11 minutes ago and nothing signed off since the last 10 minutes: asked again. A
    // draft still saves.
    await age(minutesAgo(11));
    await runWithTenant(a.id, () =>
      db
        .updateTable('assessments')
        .set({ signed_off_at: minutesAgo(11) })
        .where('assessor_id', '=', professor.id)
        .where('status', '=', 'signed_off')
        .execute(),
    );
    try {
      expect(
        (
          await call('PUT', `/api/records/${first}/review`, teacher, {
            rating: 3,
            feedback: 'Draft',
          })
        ).statusCode,
      ).toBe(200);
      expect((await signOff(first)).json<{ error: string }>().error).toBe('recent_check_required');
      // Checked now: signs off.
      await age(new Date());
      expect((await signOff(first)).statusCode).toBe(200);
      // The check is 11 minutes old, but marking went on: no new check.
      await age(minutesAgo(11));
      expect((await signOff(second)).statusCode).toBe(200);
      // Past two hours since the check, marking or not: asked again.
      await age(minutesAgo(121));
      expect((await signOff(third)).json<{ error: string }>().error).toBe('recent_check_required');
    } finally {
      await age(new Date());
    }
    expect((await signOff(fourth)).statusCode).toBe(200);
  });

  it('refuses a paging position that is not one, instead of failing', async () => {
    const bad = await call(
      'GET',
      `/api/reviews?cursor=${encodeURIComponent(`2026-99-99T00:00:00Z|${'-'.repeat(36)}`)}`,
      teacher,
    );
    expect(bad.statusCode).toBe(400);
    expect((await call('GET', '/api/notifications?cursor=nope', pupil)).statusCode).toBe(400);
  });

  it('lets only the professors of the batch review, and never a student (J7.6)', async () => {
    const id = await submitted();
    expect(
      (await call('PUT', `/api/records/${id}/review`, otherTeacher, { feedback: 'x' })).statusCode,
    ).toBe(404);
    expect((await call('GET', `/api/records/${id}/review`, otherTeacher)).statusCode).toBe(404);
    expect(
      (await call('PUT', `/api/records/${id}/review`, pupil, { feedback: 'x' })).statusCode,
    ).toBe(403);
    expect((await call('POST', `/api/records/${id}/return`, pupil, { note: 'x' })).statusCode).toBe(
      403,
    );
    expect((await call('GET', '/api/reviews', pupil)).statusCode).toBe(403);
  });

  it('returns a submitted record for correction: draft again, with the note (J7.7)', async () => {
    const id = await submitted();
    const back = await call('POST', `/api/records/${id}/return`, teacher, {
      note: 'Add the tempering step.',
    });
    expect(back.statusCode).toBe(200);
    const record = (await call('GET', `/api/records/${id}`, pupil)).json<{
      status: string;
      canEdit: boolean;
      returnNote: string;
      submittedAt: string | null;
    }>();
    expect(record).toMatchObject({
      status: 'draft',
      canEdit: true,
      returnNote: 'Add the tempering step.',
      submittedAt: null,
    });
    const inbox = (await call('GET', '/api/notifications', pupil)).json<{
      items: { type: string; body: string; link: string }[];
    }>();
    expect(inbox.items.find((n) => n.link === `/records/${id}`)).toMatchObject({
      type: 'record_returned',
      body: 'Add the tempering step.',
    });
    const kept = await runWithTenant(a.id, () =>
      db
        .selectFrom('record_revisions')
        .select(['section', 'content'])
        .where('record_id', '=', id)
        .where('reason', '=', 'returned')
        .orderBy('section')
        .execute(),
    );
    expect(kept).toEqual([
      { section: 'method', content: 'Rinse, cook, temper.' },
      { section: 'notes', content: '' },
    ]);
    // The student corrects it after the photo window has closed and submits again: it is back in
    // the queue, not flagged late, because the work itself was on time.
    await runWithTenant(a.id, async () => {
      const { session_id } = await db
        .selectFrom('work_records')
        .select('session_id')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      await db
        .updateTable('activity_sessions')
        .set({ starts_at: new Date(Date.now() - 86_400_000), upload_extended_until: null })
        .where('id', '=', session_id)
        .execute();
    });
    await call('PATCH', `/api/records/${id}`, pupil, { method: 'Rinse, cook, temper with ghee.' });
    const again = await call('POST', `/api/records/${id}/submit`, pupil);
    expect(again.statusCode).toBe(200);
    expect(again.json<{ isLate: boolean }>().isLate).toBe(false);
    // A draft cannot be reviewed, and a reviewed record is not returned.
    await call('POST', `/api/records/${id}/review/sign-off`, teacher, { feedback: 'Better' });
    expect(
      (await call('POST', `/api/records/${id}/return`, teacher, { note: 'Again' })).statusCode,
    ).toBe(409);
  });

  it('lets the principal set marking, and no one else', async () => {
    const before = (await call('GET', '/api/settings/marking', boss)).json();
    expect(before).toEqual({ enabled: true, showRating: true, showMarks: true, marksMax: 10 });
    try {
      const saved = await call('PUT', '/api/settings/marking', boss, {
        enabled: true,
        showRating: false,
        showMarks: true,
        marksMax: 20,
      });
      expect(saved.json()).toEqual({
        enabled: true,
        showRating: false,
        showMarks: true,
        marksMax: 20,
      });
      expect((await call('GET', '/api/settings/marking', teacher)).statusCode).toBe(403);
      expect((await call('PUT', '/api/settings/marking', pupil, { ...before })).statusCode).toBe(
        403,
      );
    } finally {
      await clear(
        'marking.enabled',
        'marking.show_rating',
        'marking.show_marks',
        'marking.marks_max',
      );
    }
  });
});

describe('J4.9 My records: every record of the student, newest first (Kishan, 9 Dec 2026)', () => {
  interface Mine {
    id: string;
    status: string;
    returned: boolean;
    late: boolean;
    review: {
      rating?: number | null;
      marksAwarded?: number | null;
      marksMax?: number | null;
    } | null;
  }
  const mine = async (cookie = pupil) => {
    const response = await call('GET', '/api/records/mine', cookie);
    expect(response.statusCode).toBe(200);
    return response.json<Mine[]>();
  };

  it('shows marks only once signed off, flags a returned record, and never a classmate’s (J4.9)', async () => {
    const drafted = await submitted();
    await call('PUT', `/api/records/${drafted}/review`, teacher, { rating: 2, feedback: 'Draft' });
    const signed = await submitted();
    expect((await signOff(signed)).statusCode).toBe(200);
    const returned = await submitted();
    await call('POST', `/api/records/${returned}/return`, teacher, { note: 'Add the method' });
    const theirs = await submitted(classmate);

    const list = await mine();
    const ids = list.map((r) => r.id);
    expect(ids).not.toContain(theirs);
    // Newest first: the last one made leads.
    expect(ids.indexOf(returned)).toBeLessThan(ids.indexOf(signed));
    expect(ids.indexOf(signed)).toBeLessThan(ids.indexOf(drafted));
    const byId = new Map(list.map((r) => [r.id, r]));
    // The professor's unfinished review stays the professor's.
    expect(byId.get(drafted)).toMatchObject({ status: 'submitted', review: null });
    expect(byId.get(signed)).toMatchObject({ status: 'reviewed', review: { rating: 3 } });
    expect(byId.get(returned)).toMatchObject({ status: 'draft', returned: true, review: null });
    expect(byId.get(signed)?.returned).toBe(false);
  });

  it('leaves out what the college hides, as the record itself does (J4.9, J7.3, J7.4)', async () => {
    const id = await submitted();
    await call('POST', `/api/records/${id}/review/sign-off`, teacher, {
      rating: 5,
      marksAwarded: 9,
      feedback: 'Neat.',
    });
    const reviewOf = async () => {
      const response = await call('GET', '/api/records/mine', pupil);
      const row = response.json<Mine[]>().find((r) => r.id === id);
      return { keys: Object.keys(row?.review ?? {}), body: response.body };
    };
    expect((await reviewOf()).keys).toEqual(['rating', 'marksAwarded', 'marksMax']);
    await setting('marking.show_rating', false);
    await setting('marking.show_marks', false);
    try {
      const hidden = await reviewOf();
      expect(hidden.keys).toEqual([]);
      expect(hidden.body).not.toContain('"rating"');
      expect(hidden.body).not.toContain('"marksAwarded"');
    } finally {
      await clear('marking.show_rating', 'marking.show_marks');
    }
    await setting('marking.enabled', false);
    try {
      expect((await reviewOf()).keys).toEqual([]);
    } finally {
      await clear('marking.enabled');
    }
  });

  it('is for students: staff have no records of their own to list (J4.9)', async () => {
    expect((await call('GET', '/api/records/mine', teacher)).statusCode).toBe(403);
  });
});
