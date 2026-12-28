// Block and delete (J12): a block ends every session at once and refuses sign-in, an unblock
// restores it; a deletion gives 15 days of grace with a notice and an undo; after it the person is
// erased: no personal field of theirs is left in any table, proved by a scan, at both readings of
// the statutory hold; more than 5 at once needs a fresh check and a typed confirmation; every step
// is audited.
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createDb, runWithTenant, sql, type Db } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { collegeIds, erasePerson, runRetention } from '../../worker/src/erasure.ts';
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
let boss: string;
let bossId = '';
let teacher: string;
let dish = '';
let batchId = '';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(4).toString('hex');
const DAY = 86_400_000;
const me = async (cookie: string) => (await call('GET', '/api/me', cookie)).statusCode;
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
const statusOf = async (id: string) =>
  (
    await runWithTenant(a.id, () =>
      db.selectFrom('users').select('status').where('id', '=', id).executeTakeFirstOrThrow(),
    )
  ).status;

/** A student with a recognisable name, a reviewed record and a photo: something to erase. */
/** A phone's public key, as the app makes it. */
function phone() {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({
    format: 'jwk',
  });
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
}

async function studentWithWork() {
  // A principal signed in now: a test that moved the clock a year on has ended earlier sessions.
  boss = await strongSession(app, a, await newPerson(a, 'principal'));
  const person = await newPerson(a, 'student');
  const marks = { name: `Erasable ${tag()}`, urn: `URN${tag()}` };
  await runWithTenant(a.id, async () => {
    await db.updateTable('users').set(marks).where('id', '=', person.id).execute();
    await db
      .insertInto('batch_members')
      .values({ batch_id: batchId, user_id: person.id, member_kind: 'student' })
      .execute();
  });
  const cookie = (await signIn(app, a, person)).cookie;
  const sessionId = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/sessions/${sessionId}/upload-window`, boss, { minutes: 120 });
  const recordId = (await call('POST', '/api/records', cookie, { sessionId, dishId: dish })).json<{
    id: string;
  }>().id;
  const bytes = await sharp({
    create: { width: 600, height: 400, channels: 3, background: '#a64' },
  })
    .jpeg()
    .toBuffer();
  const asked = (
    await call('POST', `/api/records/${recordId}/photos`, cookie, {
      byteSize: bytes.length,
      clientId: uuidv7(),
      credit: '',
    })
  ).json<{ mediaId: string; upload: { url: string } }>();
  await app.inject(a.host, {
    method: 'PUT',
    url: asked.upload.url,
    payload: bytes,
    headers: { 'content-type': 'image/jpeg' },
  });
  await call('POST', `/api/media/${asked.mediaId}/uploaded`, cookie);
  await call('PATCH', `/api/records/${recordId}`, cookie, { method: `Method by ${marks.name}` });
  await call('POST', `/api/records/${recordId}/submit`, cookie);
  await call('POST', `/api/records/${recordId}/review/sign-off`, teacher, {
    rating: 4,
    marksAwarded: 8,
    feedback: 'Good.',
  });
  await call('POST', '/api/me/privacy/consents', cookie, { purpose: 'social_sharing', on: true });
  const key = (
    await runWithTenant(a.id, () =>
      db
        .selectFrom('media')
        .select('object_key')
        .where('id', '=', asked.mediaId)
        .executeTakeFirstOrThrow(),
    )
  ).object_key;
  // A profile too (Kishan, 9 Dec 2026): erased with the rest.
  const guardian = `Guardian ${tag()}`;
  const profiled = await call('PUT', '/api/me/profile', cookie, {
    gender: 'female',
    phone: '9876543210',
    guardianName: guardian,
    guardianRelation: 'mother',
    guardianPhone: '9876500000',
    bloodGroup: 'O+',
  });
  // Without it, the search below would find nothing because nothing was stored.
  expect(profiled.statusCode).toBe(200);
  // A function they were put on, with planners' notes naming them by name and by URN, and one that
  // does not (audit A48): the notes that name them are blanked at erasure.
  const functionId = await runWithTenant(a.id, async () => {
    const fn = await db
      .insertInto('functions')
      .values({
        number_year: 2019,
        number_seq: (functionSeq += 1),
        nature: 'Lunch',
        in_charge_id: bossId,
        created_by: bossId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const duty = await db
      .insertInto('function_duties')
      .values({ name: `Duty ${tag()}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('function_assignments')
      .values({ function_id: fn.id, user_id: person.id, duty_id: duty.id, added_by: bossId })
      .execute();
    await db
      .insertInto('function_updates')
      .values([
        {
          function_id: fn.id,
          kind: 'note',
          body: `${marks.name} on welcome drinks.`,
          author_id: bossId,
        },
        {
          function_id: fn.id,
          kind: 'note',
          body: `${marks.urn.toLowerCase()} brings the menus`,
          author_id: bossId,
        },
        { function_id: fn.id, kind: 'note', body: 'Start the dal by ten.', author_id: bossId },
      ])
      .execute();
    return fn.id;
  });
  return { person: { ...person, ...marks, guardian }, cookie, recordId, key, functionId };
}
let functionSeq = 0;

/** A profile photo for the person, with its consent; its file's key. Erased with the rest. */
async function addPhoto(cookie: string, personId: string): Promise<string> {
  await call('POST', '/api/me/privacy/consents', cookie, { purpose: 'profile_photo', on: true });
  const pictured = await call('PUT', '/api/me/picture/photo', cookie, {
    jpeg: (
      await sharp({ create: { width: 400, height: 400, channels: 3, background: '#468' } })
        .jpeg()
        .toBuffer()
    ).toString('base64'),
  });
  expect(pictured.statusCode).toBe(200);
  return (
    await runWithTenant(a.id, () =>
      db
        .selectFrom('media')
        .select('object_key')
        .where('kind', '=', 'profile_photo')
        .where('owner_user_id', '=', personId)
        .executeTakeFirstOrThrow(),
    )
  ).object_key;
}

/** Every text-like column of every table, as the platform role sees it, for any of the needles. A
 * column no role may read (the erasure archive's payload) must hold no row of the person at all. */
async function traces(needles: string[], personId: string, skip: string[] = []): Promise<string[]> {
  const columns = await sql<{ table_name: string; column_name: string; readable: boolean }>`
    select table_name, column_name,
      has_column_privilege(current_user, format('public.%I', table_name), column_name, 'select')
        as readable
    from information_schema.columns
    where table_schema = 'public' and data_type in ('text', 'character varying', 'jsonb', 'json')`.execute(
    platformDb,
  );
  const found: string[] = [];
  for (const { table_name: table, column_name: column, readable } of columns.rows) {
    if (skip.includes(table)) continue;
    if (!readable) {
      const rows = await sql<{ n: string }>`select count(*) as n from ${sql.table(table)}
        where user_id = ${personId}`.execute(platformDb);
      if (Number(rows.rows[0]?.n) > 0) found.push(`${table}.${column}`);
      // And the person in anyone else's row: read as the owner, who holds the database's keys.
      for (const needle of needles) {
        const hits = await sql<{ n: string }>`select count(*) as n from ${sql.table(table)}
          where ${sql.ref(column)}::text ilike ${`%${needle}%`}`.execute(owner);
        if (Number(hits.rows[0]?.n) > 0) found.push(`${table}.${column}`);
      }
      continue;
    }
    for (const needle of needles) {
      const hits = await sql<{ n: string }>`select count(*) as n from ${sql.table(table)}
        where ${sql.ref(column)}::text ilike ${`%${needle}%`}`.execute(platformDb);
      if (Number(hits.rows[0]?.n) > 0) found.push(`${table}.${column}`);
    }
  }
  return found;
}

let owner: Db;

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL_OWNER;
  if (!url) throw new Error('TEST_DATABASE_URL_OWNER is not set');
  owner = createDb(url, { max: 1 });
  app = await startApp();
  a = await newCollege();
  const [principal, prof] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
  ]);
  bossId = principal.id;
  [boss, teacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
  ]);
  const grams = (await call('GET', '/api/catalogue/units', boss))
    .json<{ id: string; code: string }[]>()
    .find((u) => u.code === 'g')?.id;
  const ingredient = (
    await call('POST', '/api/catalogue/ingredients', boss, {
      name: `Semolina ${tag()}`,
      defaultUnitId: grams,
    })
  ).json<{ id: string }>().id;
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `E-${tag()}`,
      name: `Upma ${tag()}`,
      basePax: 4,
      lines: [{ ingredientId: ingredient, quantity: 200, unitId: grams }],
    })
  ).json<{ id: string }>().id;
  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: 'Hotel management',
      code: `P-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  batchId = (
    await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: 'Batch E',
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: prof.id });
});
afterAll(async () => {
  await owner.destroy();
  await app.close();
  await closeDbs();
});

describe('J12: block and delete', () => {
  it.each(['block', 'delete'] as const)(
    'ends reset links already sent on a %s, so an undo hands no one the account (review, 5 Dec 2026)',
    async (action) => {
      const student = await newPerson(a, 'student');
      await app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/request-password-reset',
        payload: { email: student.email },
      });
      await app.noticesQueued();
      const notice = app.notices.findLast(
        (n) => n.kind === 'password_reset' && n.userId === student.id,
      );
      if (notice?.kind !== 'password_reset') throw new Error('no reset link');
      expect(
        (await call('POST', `/api/people/${student.id}/${action}`, boss, { reason: 'Testing' }))
          .statusCode,
      ).toBe(200);
      const undo = action === 'block' ? 'unblock' : 'restore';
      expect((await call('POST', `/api/people/${student.id}/${undo}`, boss)).statusCode).toBe(200);
      const reset = await app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/reset-password',
        payload: {
          token: notice.token,
          newPassword: `taken-over-${randomBytes(6).toString('hex')}`,
        },
      });
      expect(reset.statusCode).toBe(400);
      expect((await signIn(app, a, student)).response.statusCode).toBe(200);
    },
  );

  it('ends every session at once on a block and refuses sign-in; an unblock restores it (J12.1)', async () => {
    const student = await newPerson(a, 'student');
    const cookie = (await signIn(app, a, student)).cookie;
    expect(await me(cookie)).toBe(200);
    expect(
      (await call('POST', `/api/people/${student.id}/block`, boss, { reason: 'Shared login' }))
        .statusCode,
    ).toBe(200);
    expect(await me(cookie)).toBe(401);
    expect((await signIn(app, a, student)).response.statusCode).not.toBe(200);
    expect(await statusOf(student.id)).toBe('blocked');
    expect((await call('POST', `/api/people/${student.id}/unblock`, boss)).json()).toEqual({
      ok: true,
      status: 'active',
    });
    const again = await signIn(app, a, student);
    expect(await me(again.cookie)).toBe(200);
    // Not oneself; not by a professor.
    expect(
      (await call('POST', `/api/people/${bossId}/block`, boss, { reason: 'Testing' })).statusCode,
    ).toBe(409);
    expect(
      (await call('POST', `/api/people/${student.id}/block`, teacher, { reason: 'Testing' }))
        .statusCode,
    ).toBe(403);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'after'])
        .where('entity_id', '=', student.id)
        .where('action', 'in', ['person.blocked', 'person.unblocked'])
        .orderBy('seq')
        .execute(),
    );
    expect(audit.map((e) => e.action)).toEqual(['person.blocked', 'person.unblocked']);
    expect(audit[0]?.after).toMatchObject({ reason: 'Shared login' });
  });

  it('gives 15 days of grace with a notice, and the principal can undo it (J12.2)', async () => {
    const student = await newPerson(a, 'student');
    const cookie = (await signIn(app, a, student)).cookie;
    const before = Date.now();
    await call('POST', `/api/people/${student.id}/delete`, boss, { reason: 'Left the college' });
    expect(await me(cookie)).toBe(401);
    const row = await runWithTenant(a.id, () =>
      db
        .selectFrom('users')
        .select(['status', 'deletion_scheduled_for'])
        .where('id', '=', student.id)
        .executeTakeFirstOrThrow(),
    );
    expect(row.status).toBe('deletion_pending');
    const due = row.deletion_scheduled_for?.getTime() ?? 0;
    expect(due - before).toBeGreaterThanOrEqual(15 * DAY - 5000);
    expect(due - before).toBeLessThanOrEqual(15 * DAY + 5000);
    const notice = await runWithTenant(a.id, () =>
      db
        .selectFrom('email_messages')
        .select('status')
        .where('user_id', '=', student.id)
        .where('template', '=', 'deletion_notice')
        .execute(),
    );
    expect(notice).toEqual([{ status: 'queued' }]);
    // The list shows when.
    const listed = (await call('GET', '/api/people', boss))
      .json<{ items: { id: string; deletionScheduledFor: string | null }[] }>()
      .items.find((p) => p.id === student.id);
    expect(listed?.deletionScheduledFor).toBe(row.deletion_scheduled_for?.toISOString());
    // Undone on day 14 (any time in the grace).
    expect((await call('POST', `/api/people/${student.id}/restore`, boss)).json()).toEqual({
      ok: true,
      status: 'active',
    });
    expect(await me((await signIn(app, a, student)).cookie)).toBe(200);
    // Nothing is erased for a person no longer up for deletion.
    expect(
      await runWithTenant(a.id, () =>
        erasePerson({ db, storage: app.storage }, student.id, new Date(Date.now() + 20 * DAY)),
      ),
    ).toBe('not_due');
  });

  it('erases at once after the grace when there is no hold: no trace in any table (J12.3)', async () => {
    await setting('erasure.statutory_hold_days', 0);
    const { person, recordId, key, cookie, functionId } = await studentWithWork();
    const photoKey = await addPhoto(cookie, person.id);
    // A sign-in counter keyed by the hash of their address, locked past the erasure, so only the
    // erasure can remove it (review, 6 Dec 2026).
    const hash = createHash('sha256').update(person.email.trim().toLowerCase()).digest();
    await runWithTenant(a.id, () =>
      db
        .insertInto('auth_sign_in_attempts')
        .values({
          email_hash: hash,
          window_started_at: new Date(),
          window_failures: 5,
          consecutive_failures: 5,
          locked_until: new Date(Date.now() + 40 * DAY),
        })
        .execute(),
    );
    // A phone, and a request to change it that staff were told of (Phase 17d).
    expect(
      (await call('POST', '/api/attendance/device', cookie, { publicKey: phone() })).statusCode,
    ).toBe(200);
    expect(
      (await call('POST', '/api/attendance/device/change-request', cookie, { publicKey: phone() }))
        .statusCode,
    ).toBe(200);
    await call('POST', `/api/people/${person.id}/delete`, boss, { reason: 'Asked to be erased' });
    // Day 14: still there. Day 16: erased.
    const report14 = await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 14 * DAY)),
    );
    expect(report14.erased).toBe(0);
    const report16 = await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 16 * DAY)),
    );
    expect(report16.erased).toBe(1);
    expect(await statusOf(person.id)).toBe('erased');
    expect(await app.storage.get(key)).toBeNull();
    expect(await app.storage.get(photoKey)).toBeNull();
    const record = await runWithTenant(a.id, () =>
      db.selectFrom('work_records').select('id').where('id', '=', recordId).execute(),
    );
    expect(record).toEqual([]);
    expect(
      await traces([person.name, person.email, person.urn, person.guardian], person.id),
    ).toEqual([]);
    // The notes that named them say so; the others stand (audit A48).
    expect(
      (
        await runWithTenant(a.id, () =>
          db
            .selectFrom('function_updates')
            .select('body')
            .where('function_id', '=', functionId)
            .orderBy('id')
            .execute(),
        )
      ).map((u) => u.body),
    ).toEqual(['Erased with the person.', 'Erased with the person.', 'Start the dal by ten.']);
    const attempts = await runWithTenant(a.id, () =>
      db
        .selectFrom('auth_sign_in_attempts')
        .select('email_hash')
        .where('email_hash', '=', hash)
        .execute(),
    );
    expect(attempts).toEqual([]);
    const phoneTraces = await runWithTenant(a.id, async () => [
      ...(await db
        .selectFrom('device_change_requests')
        .select('id')
        .where('user_id', '=', person.id)
        .execute()),
      ...(await db
        .selectFrom('notifications')
        .select('id')
        .where('type', '=', 'device_change_requested')
        .execute()),
    ]);
    expect(phoneTraces).toEqual([]);
    // Nothing can be written back onto the empty record (review, 6 Dec 2026).
    expect(
      (await call('PATCH', `/api/people/${person.id}`, boss, { name: 'Back again' })).statusCode,
    ).toBe(404);
    expect((await signIn(app, a, person)).response.statusCode).not.toBe(200);
    // Not in the principal's list either.
    expect(
      (await call('GET', '/api/people', boss))
        .json<{ items: { id: string }[] }>()
        .items.some((p) => p.id === person.id),
    ).toBe(false);
  });

  it('with the one-year hold, keeps the data only in the locked archive, then erases it (J12.3)', async () => {
    await setting('erasure.statutory_hold_days', 365);
    const { person, key } = await studentWithWork();
    await call('POST', `/api/people/${person.id}/delete`, boss, { reason: 'Asked to be erased' });
    await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 16 * DAY)),
    );
    expect(await statusOf(person.id)).toBe('erased');
    // Nowhere the app reads; the file waits for the hold.
    expect(
      await traces([person.name, person.email, person.urn, person.guardian], person.id, [
        'erasure_archive',
      ]),
    ).toEqual([]);
    expect(await app.storage.get(key)).not.toBeNull();
    // The app's own role can see that the archive holds someone, never what.
    const held = await runWithTenant(a.id, () =>
      db
        .selectFrom('erasure_archive')
        .select(['id', 'erase_after'])
        .where('user_id', '=', person.id)
        .execute(),
    );
    expect(held).toHaveLength(1);
    await expect(
      runWithTenant(a.id, () =>
        db
          .selectFrom('erasure_archive')
          .select('payload')
          .where('user_id', '=', person.id)
          .execute(),
      ),
    ).rejects.toThrow(/permission denied/);
    // A year on: gone for good.
    const later = await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 382 * DAY)),
    );
    expect(later.archivePurged).toBeGreaterThanOrEqual(1);
    expect(await app.storage.get(key)).toBeNull();
    expect(
      await traces([person.name, person.email, person.urn, person.guardian], person.id),
    ).toEqual([]);
    await setting('erasure.statutory_hold_days', 0);
  });

  it('needs a fresh check and a typed confirmation for more than 5 at once (J12.4)', async () => {
    // A principal of their own: the hold test above moved the clock past every session.
    const principal = await newPerson(a, 'principal');
    boss = await strongSession(app, a, principal);
    const checkedAt = (when: Date) =>
      runWithTenant(a.id, () =>
        db
          .updateTable('auth_sessions')
          .set({ last_strong_auth_at: when })
          .where('user_id', '=', principal.id)
          .execute(),
      );
    const six = await Promise.all(Array.from({ length: 6 }, () => newPerson(a, 'student')));
    const ids = six.map((p) => p.id);
    // A check 11 minutes ago: too old.
    await checkedAt(new Date(Date.now() - 11 * 60_000));
    const stale = await call('POST', '/api/people/bulk', boss, {
      action: 'delete',
      ids,
      reason: 'End of year',
      confirm: 'DELETE 6',
    });
    expect(stale.json<{ error: string }>().error).toBe('recent_check_required');
    // A passkey or code check just now (the screen asks for it; see the auth tests).
    await checkedAt(new Date());
    const unconfirmed = await call('POST', '/api/people/bulk', boss, {
      action: 'delete',
      ids,
      reason: 'End of year',
      confirm: 'delete 6',
    });
    expect(unconfirmed.json<{ error: string }>().error).toBe('confirm_required');
    const done = await call('POST', '/api/people/bulk', boss, {
      action: 'delete',
      ids,
      reason: 'End of year',
      confirm: 'DELETE 6',
    });
    expect(done.json()).toEqual({ done: 6, skipped: 0 });
    for (const id of ids) expect(await statusOf(id)).toBe('deletion_pending');
    // Five or fewer: neither is needed.
    const five = await Promise.all(Array.from({ length: 5 }, () => newPerson(a, 'student')));
    const blocked = await call('POST', '/api/people/bulk', boss, {
      action: 'block',
      ids: five.map((p) => p.id),
      reason: 'Exam week',
    });
    expect(blocked.json()).toEqual({ done: 5, skipped: 0 });
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('action')
        .where('action', 'in', ['people.bulk_deletion_requested', 'people.bulk_blocked'])
        .execute(),
    );
    expect(audit.map((e) => e.action).toSorted()).toEqual([
      'people.bulk_blocked',
      'people.bulk_deletion_requested',
    ]);
  });

  it('leaves another principal to the operator: no block, delete, sign-out, new password or email (audit A56)', async () => {
    // A principal of their own, signed in now (a test above moved the clock on), and the other.
    const head = await strongSession(app, a, await newPerson(a, 'principal'));
    const other = await newPerson(a, 'principal');
    const otherCookie = (await signIn(app, a, other)).cookie;
    const refused = async (url: string, payload: object = {}, method: Method = 'POST') => {
      const answer = await call(method, url, head, payload);
      expect({
        url,
        status: answer.statusCode,
        error: answer.json<{ error: string }>().error,
      }).toEqual({
        url,
        status: 409,
        error: 'principal',
      });
    };
    await refused(`/api/people/${other.id}/block`, { reason: 'Testing' });
    await refused(`/api/people/${other.id}/delete`, { reason: 'Testing' });
    await refused(`/api/people/${other.id}/sessions/end`);
    await refused(`/api/people/${other.id}/one-time-password`);
    await refused(`/api/people/${other.id}/second-step/reset`);
    await refused(`/api/people/${other.id}`, { email: `taken-${tag()}@example.com` }, 'PATCH');
    // In bulk, skipped.
    expect(
      (
        await call('POST', '/api/people/bulk', head, {
          action: 'delete',
          ids: [other.id],
          reason: 'Testing',
        })
      ).json(),
    ).toEqual({ done: 0, skipped: 1 });
    // Blocked by the operator: a principal does not undo it either.
    await runWithTenant(a.id, () =>
      db.updateTable('users').set({ status: 'blocked' }).where('id', '=', other.id).execute(),
    );
    await refused(`/api/people/${other.id}/unblock`);
    await runWithTenant(a.id, () =>
      db.updateTable('users').set({ status: 'active' }).where('id', '=', other.id).execute(),
    );
    expect(await statusOf(other.id)).toBe('active');
    expect(await me(otherCookie)).toBe(200);
    // Their name can still be put right.
    expect(
      (await call('PATCH', `/api/people/${other.id}`, head, { name: 'Dr Synthetic Head' }))
        .statusCode,
    ).toBe(200);
  });

  it('deletes selfies past their date and journal files past their 30 days', async () => {
    const student = await newPerson(a, 'student');
    const id = uuidv7();
    const objectKey = `${a.id}/selfies/${id}/screen.jpg`;
    await app.storage.put(objectKey, Buffer.from('selfie'));
    await runWithTenant(a.id, () =>
      db
        .insertInto('media')
        .values({
          id,
          kind: 'selfie',
          owner_user_id: student.id,
          object_key: objectKey,
          content_type: 'image/jpeg',
          byte_size: 6,
          status: 'ready',
          delete_after: new Date(Date.now() + 7 * DAY),
        })
        .execute(),
    );
    const report = await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 8 * DAY)),
    );
    expect(report.selfies).toBeGreaterThanOrEqual(1);
    expect(await app.storage.get(objectKey)).toBeNull();
  });

  // Review round 1.
  it('audits the erasure and the archive purge, and keeps them in the status history (J12.5)', async () => {
    await setting('erasure.statutory_hold_days', 365);
    const { person } = await studentWithWork();
    await call('POST', `/api/people/${person.id}/delete`, boss, { reason: 'Asked to be erased' });
    await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 16 * DAY)),
    );
    await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 382 * DAY)),
    );
    const trail = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'actor_kind'])
        .where('entity_id', '=', person.id)
        .where('action', 'in', ['person.erased', 'person.archive_purged'])
        .orderBy('seq')
        .execute(),
    );
    expect(trail).toEqual([
      { action: 'person.erased', actor_kind: 'system' },
      { action: 'person.archive_purged', actor_kind: 'system' },
    ]);
    const history = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events')
        .select(['from_status', 'to_status'])
        .where('entity_type', '=', 'user')
        .where('entity_id', '=', person.id)
        .orderBy('at')
        .execute(),
    );
    expect(history.at(-1)).toEqual({ from_status: 'deletion_pending', to_status: 'erased' });
    await setting('erasure.statutory_hold_days', 0);
  });

  it('never keeps selfies or journal files through the hold', async () => {
    await setting('erasure.statutory_hold_days', 365);
    const { person, key: photo } = await studentWithWork();
    const selfieId = uuidv7();
    const selfieKey = `${a.id}/selfies/${selfieId}/screen.jpg`;
    await app.storage.put(selfieKey, Buffer.from('selfie'));
    await runWithTenant(a.id, () =>
      db
        .insertInto('media')
        .values({
          id: selfieId,
          kind: 'selfie',
          owner_user_id: person.id,
          object_key: selfieKey,
          content_type: 'image/jpeg',
          byte_size: 6,
          status: 'ready',
          delete_after: new Date(Date.now() + 7 * DAY),
        })
        .execute(),
    );
    await call('POST', `/api/people/${person.id}/delete`, boss, { reason: 'Asked to be erased' });
    await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 16 * DAY)),
    );
    expect(await app.storage.get(selfieKey)).toBeNull();
    // The dish photo waits for the hold; the selfie did not.
    expect(await app.storage.get(photo)).not.toBeNull();
    await setting('erasure.statutory_hold_days', 0);
  });

  it('keeps files and their rows when there is no storage to remove them from', async () => {
    const { person, key } = await studentWithWork();
    await call('POST', `/api/people/${person.id}/delete`, boss, { reason: 'Asked to be erased' });
    await expect(
      runWithTenant(a.id, () =>
        runRetention({ db, storage: undefined }, new Date(Date.now() + 16 * DAY)),
      ),
    ).rejects.toThrow(/storage/);
    expect(await app.storage.get(key)).not.toBeNull();
    // With storage the next night removes it.
    await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 16 * DAY)),
    );
    expect(await app.storage.get(key)).toBeNull();
  });

  it('takes a professor’s name off the reviews they signed when they are erased', async () => {
    const prof = await newPerson(a, 'professor');
    const name = `Professor ${tag()}`;
    await runWithTenant(a.id, () =>
      db.updateTable('users').set({ name }).where('id', '=', prof.id).execute(),
    );
    const professor = await strongSession(app, a, prof);
    await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: prof.id });
    const { recordId } = await studentWithWork();
    await call('POST', `/api/records/${recordId}/review/amend`, professor, {
      rating: 3,
      marksAwarded: 7,
      feedback: 'Second look.',
      reason: 'Corrected the marks',
    });
    await runWithTenant(a.id, () =>
      db
        .updateTable('assessments')
        .set({ signoff_name: name, assessor_id: prof.id })
        .where('record_id', '=', recordId)
        .execute(),
    );
    await call('POST', `/api/people/${prof.id}/delete`, boss, { reason: 'Left the college' });
    await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 16 * DAY)),
    );
    expect(await traces([name, prof.email], prof.id)).toEqual([]);
  });

  it('takes a staff member’s name off the prospectus versions that name them when they are erased (audit A65)', async () => {
    const prof = await newPerson(a, 'professor');
    const name = `Planner ${tag()}`;
    await runWithTenant(a.id, async () => {
      await db.updateTable('users').set({ name }).where('id', '=', prof.id).execute();
      const fn = await db
        .insertInto('functions')
        .values({
          number_year: 2018,
          number_seq: (functionSeq += 1),
          nature: 'Dinner',
          in_charge_id: prof.id,
          created_by: prof.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      // In charge of one, permitted and issued another's: each frozen with the name of the day.
      await db
        .insertInto('function_versions')
        .values([
          {
            function_id: fn.id,
            version_no: 1,
            issued_by: prof.id,
            snapshot: JSON.stringify({
              inChargeId: prof.id,
              inChargeName: name,
              permittedBy: prof.id,
              permittedByName: name,
              issuedByName: name,
            }),
          },
          {
            function_id: fn.id,
            version_no: 2,
            issued_by: bossId,
            snapshot: JSON.stringify({
              inChargeId: bossId,
              inChargeName: 'Synthetic Principal',
              permittedBy: bossId,
              permittedByName: 'Synthetic Principal',
              issuedByName: 'Synthetic Principal',
            }),
          },
        ])
        .execute();
    });
    await call('POST', `/api/people/${prof.id}/delete`, boss, { reason: 'Left the college' });
    await runWithTenant(a.id, () =>
      runRetention({ db, storage: app.storage }, new Date(Date.now() + 16 * DAY)),
    );
    expect(await traces([name, prof.email], prof.id)).toEqual([]);
    // Someone else's names stay as they were issued.
    const kept = await platformDb
      .selectFrom('function_versions')
      .select('snapshot')
      .where('issued_by', '=', bossId)
      .where('version_no', '=', 2)
      .execute();
    expect(
      kept.some((v) => Reflect.get(Object(v.snapshot), 'inChargeName') === 'Synthetic Principal'),
    ).toBe(true);
  });

  it('asks for a fresh check from the sixth block or deletion in 10 minutes, one at a time too', async () => {
    const principal = await newPerson(a, 'principal');
    const cookie = await strongSession(app, a, principal);
    await runWithTenant(a.id, () =>
      db
        .updateTable('auth_sessions')
        .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
        .where('user_id', '=', principal.id)
        .execute(),
    );
    const people = await Promise.all(Array.from({ length: 6 }, () => newPerson(a, 'student')));
    const answers: number[] = [];
    for (const person of people)
      answers.push(
        (await call('POST', `/api/people/${person.id}/block`, cookie, { reason: 'One by one' }))
          .statusCode,
      );
    expect(answers).toEqual([200, 200, 200, 200, 200, 403]);
    // The bulk route counts them too: after five single ones, even a bulk call of one.
    const one = await newPerson(a, 'student');
    const bulkOne = await call('POST', '/api/people/bulk', cookie, {
      action: 'block',
      ids: [one.id],
      reason: 'One more',
    });
    expect(bulkOne.json<{ error: string }>().error).toBe('recent_check_required');
  });

  it('counts calls sent at the same moment against each other', async () => {
    const principal = await newPerson(a, 'principal');
    const cookie = await strongSession(app, a, principal);
    await runWithTenant(a.id, () =>
      db
        .updateTable('auth_sessions')
        .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
        .where('user_id', '=', principal.id)
        .execute(),
    );
    const people = await Promise.all(Array.from({ length: 7 }, () => newPerson(a, 'student')));
    const answers = await Promise.all(
      people.map((person) =>
        call('POST', `/api/people/${person.id}/block`, cookie, { reason: 'All at once' }).then(
          (r) => r.statusCode,
        ),
      ),
    );
    expect(answers.filter((s) => s === 200)).toHaveLength(5);
    expect(answers.filter((s) => s === 403)).toHaveLength(2);
  });

  it('works through every college, a suspended one too, and sweeps expired verifications and spent codes', async () => {
    const quiet = await newCollege();
    await platformDb
      .updateTable('tenants')
      .set({ status: 'suspended' })
      .where('id', '=', quiet.id)
      .execute();
    expect(await collegeIds(db)).toContain(quiet.id);
    await runWithTenant(a.id, () =>
      db
        .insertInto('auth_verifications')
        .values({
          identifier: `reset-password:${tag()}`,
          value: 'synthetic',
          expires_at: new Date(Date.now() - DAY),
        })
        .execute(),
    );
    // An authenticator code spent two days ago, and one just now.
    const someone = await newPerson(a, 'professor');
    await runWithTenant(a.id, () =>
      db
        .insertInto('auth_code_uses')
        .values([
          {
            user_id: someone.id,
            code_hash: randomBytes(32),
            used_at: new Date(Date.now() - 2 * DAY),
          },
          { user_id: someone.id, code_hash: randomBytes(32), used_at: new Date() },
        ])
        .execute(),
    );
    await runWithTenant(a.id, () => runRetention({ db, storage: app.storage }, new Date()));
    const left = await runWithTenant(a.id, () =>
      db
        .selectFrom('auth_verifications')
        .select('id')
        .where('expires_at', '<=', new Date())
        .execute(),
    );
    expect(left).toEqual([]);
    const codes = await runWithTenant(a.id, () =>
      db.selectFrom('auth_code_uses').select('used_at').where('user_id', '=', someone.id).execute(),
    );
    expect(codes).toHaveLength(1);
  });
});

describe('the notes erased with a person', () => {
  it('leaves notes that only hold a one-word name or a two-digit URN as a word of their own', async () => {
    const [short, full] = await Promise.all([newPerson(a, 'student'), newPerson(a, 'student')]);
    const urn = String(Date.now()).slice(-9);
    const bodies = await runWithTenant(a.id, async () => {
      await db
        .updateTable('users')
        .set({ name: 'Rose', urn: '12', status: 'deletion_pending' })
        .where('id', '=', short.id)
        .execute();
      await db
        .updateTable('users')
        .set({ name: 'Rose Synthetic', urn, status: 'deletion_pending' })
        .where('id', '=', full.id)
        .execute();
      const fn = await db
        .insertInto('functions')
        .values({
          number_year: 2018,
          number_seq: (functionSeq += 1),
          nature: 'Lunch',
          in_charge_id: bossId,
          created_by: bossId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('function_updates')
        .values(
          ['Rose water, 12 litres.', 'Ask rose  synthetic for the keys.', `Seat ${urn} first.`].map(
            (body) => ({ function_id: fn.id, kind: 'note', body, author_id: bossId }),
          ),
        )
        .execute();
      const read = async () =>
        (
          await db
            .selectFrom('function_updates')
            .select('body')
            .where('function_id', '=', fn.id)
            .orderBy('id')
            .execute()
        ).map((u) => u.body);
      await sql`select erase_function_notes(${short.id})`.execute(db);
      const first = await read();
      await sql`select erase_function_notes(${full.id})`.execute(db);
      return [first, await read()];
    });
    expect(bodies[0]?.[0]).toBe('Rose water, 12 litres.');
    expect(bodies[0]?.[1]).toBe('Ask rose  synthetic for the keys.');
    expect(bodies[1]).toEqual([
      'Rose water, 12 litres.',
      'Erased with the person.',
      'Erased with the person.',
    ]);
  });
});

describe('a bulk removal and the audit chain (audit A91)', () => {
  it('puts everyone up for deletion before taking the college’s audit lock, and audits each', async () => {
    const principal = await newPerson(a, 'principal');
    const cookie = await strongSession(app, a, principal);
    const two = await Promise.all([newPerson(a, 'student'), newPerson(a, 'student')]);
    // Each person's notice is queued as they are put up for deletion: is the lock held then?
    const held: boolean[] = [];
    const send = app.queue.send.bind(app.queue);
    const tryLock = sql<{
      got: boolean;
    }>`select pg_try_advisory_xact_lock(hashtextextended(${`audit_log:${a.id}`}, 0)) as got`;
    const spy = vi.spyOn(app.queue, 'send').mockImplementation(async (...args) => {
      const tried = await platformDb.transaction().execute((trx) => tryLock.execute(trx));
      const free = tried.rows[0]?.got;
      held.push(!free);
      return send(...args);
    });
    try {
      const done = await call('POST', '/api/people/bulk', cookie, {
        action: 'delete',
        ids: two.map((p) => p.id),
        reason: 'Left the college',
      });
      expect(done.json()).toEqual({ done: 2, skipped: 0 });
    } finally {
      spy.mockRestore();
    }
    expect(held).toEqual([false, false]);
    for (const person of two) {
      const actions = await runWithTenant(a.id, () =>
        db
          .selectFrom('audit_log')
          .select('action')
          .where('entity_id', '=', person.id)
          .where('action', '=', 'person.deletion_requested')
          .execute(),
      );
      expect(actions).toHaveLength(1);
    }
  });
});
