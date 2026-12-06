// The showcase (J11): a professor picks up to 3 reviewed records of a dish from their batch; another
// batch's students see the picks' photos and captions, never the rest of the record; a name only
// with its student's consent, hidden as soon as it is withdrawn; erasing the record removes the pick.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
import sharp from 'sharp';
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
let otherTeacher: string;
let newcomer: string;
let dish = '';
let oldBatch = '';
let newBatch = '';
const reviewed: { id: string; cookie: string; photo: string }[] = [];
let unreviewed = { id: '', photo: '' };

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');

interface Showcase {
  picks: {
    id: string;
    caption: string | null;
    name: string | null;
    batch: string;
    photos: string[];
  }[];
}
const showcase = async (cookie: string) =>
  (await call('GET', `/api/dishes/${dish}/showcase`, cookie)).json<Showcase>();
const pick = (id: string, cookie = teacher, caption?: string) =>
  call('POST', `/api/records/${id}/showcase`, cookie, caption ? { caption } : {});

async function batch(name: string, startYear: number): Promise<string> {
  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: `Programme ${tag()}`,
      code: `P-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  return (
    await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name,
      startYear,
      courseEndsOn: `${startYear + 3}-05-31`,
    })
  ).json<{ id: string }>().id;
}

/** A student of the old batch with a submitted record of the dish and one photo. */
async function written(sessionId: string) {
  const student = await newPerson(a, 'student');
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values({ batch_id: oldBatch, user_id: student.id, member_kind: 'student' })
      .execute(),
  );
  const cookie = (await signIn(app, a, student)).cookie;
  const id = (await call('POST', '/api/records', cookie, { sessionId, dishId: dish })).json<{
    id: string;
  }>().id;
  const bytes = await sharp({
    create: { width: 900, height: 700, channels: 3, background: '#b73' },
  })
    .jpeg()
    .toBuffer();
  const asked = (
    await call('POST', `/api/records/${id}/photos`, cookie, {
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
  await call('PATCH', `/api/records/${id}`, cookie, { method: 'Fold the dough in thirds.' });
  const done = await call('POST', `/api/records/${id}/submit`, cookie);
  if (done.statusCode !== 200) throw new Error(`submit failed: ${done.body}`);
  return { id, cookie, photo: asked.mediaId };
}

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, prof, other, fresh] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
  ]);
  [boss, teacher, otherTeacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
    strongSession(app, a, other),
  ]);
  newcomer = (await signIn(app, a, fresh)).cookie;
  const grams = (await call('GET', '/api/catalogue/units', boss))
    .json<{ id: string; code: string }[]>()
    .find((u) => u.code === 'g')?.id;
  const flour = (
    await call('POST', '/api/catalogue/ingredients', boss, {
      name: `Maida ${tag()}`,
      defaultUnitId: grams,
    })
  ).json<{ id: string }>().id;
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `C-${tag()}`,
      name: `Croissant ${tag()}`,
      basePax: 4,
      lines: [{ ingredientId: flour, quantity: 500, unitId: grams }],
    })
  ).json<{ id: string }>().id;
  oldBatch = await batch('Batch of 2025', 2025);
  newBatch = await batch('Batch of 2026', 2026);
  await call('POST', `/api/academic/batches/${oldBatch}/faculty`, boss, { userId: prof.id });
  await call('POST', `/api/academic/batches/${newBatch}/faculty`, boss, { userId: other.id });
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values({ batch_id: newBatch, user_id: fresh.id, member_kind: 'student' })
      .execute(),
  );
  const sessionId = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId: oldBatch,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/sessions/${sessionId}/upload-window`, boss, { minutes: 120 });
  for (let i = 0; i < 4; i += 1) {
    const done = await written(sessionId);
    const signed = await call('POST', `/api/records/${done.id}/review/sign-off`, teacher, {
      rating: 5,
      marksAwarded: 9,
      feedback: 'Even layers.',
    });
    if (signed.statusCode !== 200) throw new Error(`sign-off failed: ${signed.body}`);
    reviewed.push(done);
  }
  unreviewed = await written(sessionId);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J11: the showcase', () => {
  it('lets the batch’s professor pick up to 3 reviewed records of a dish (J11.1)', async () => {
    const [one, two, three, four] = reviewed;
    expect((await pick(one?.id ?? '', teacher, 'The flakiest lamination')).statusCode).toBe(200);
    expect((await pick(two?.id ?? '')).statusCode).toBe(200);
    expect((await pick(three?.id ?? '')).statusCode).toBe(200);
    const full = await pick(four?.id ?? '');
    expect(full.statusCode).toBe(409);
    expect(full.json<{ error: string }>().error).toBe('showcase_full');
    expect((await call('GET', `/api/records/${four?.id}/showcase`, teacher)).json()).toMatchObject({
      eligible: true,
      picked: false,
      count: 3,
      max: 3,
    });
    // Not a record no one reviewed; not another batch's professor; never a student.
    expect((await pick(unreviewed.id)).json<{ error: string }>().error).toBe('not_reviewed');
    expect((await pick(four?.id ?? '', otherTeacher)).statusCode).toBe(404);
    expect((await pick(four?.id ?? '', newcomer)).statusCode).toBe(403);
    // The principal may swap one.
    // A new caption for a pick is audited with the old one.
    await pick(two?.id ?? '', teacher, 'Even proof');
    const changed = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('action', '=', 'showcase.caption_changed')
        .where('entity_id', '=', two?.id ?? '')
        .executeTakeFirstOrThrow(),
    );
    expect(changed).toMatchObject({ before: { caption: null }, after: { caption: 'Even proof' } });
    await call('POST', `/api/records/${three?.id}/showcase/remove`, boss);
    expect((await pick(four?.id ?? '', boss)).statusCode).toBe(200);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('action')
        .where('entity_id', '=', three?.id ?? '')
        .where('action', 'in', ['showcase.picked', 'showcase.removed'])
        .orderBy('seq')
        .execute(),
    );
    expect(audit.map((e) => e.action)).toEqual(['showcase.picked', 'showcase.removed']);
    const removal = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('before')
        .where('action', '=', 'showcase.removed')
        .where('entity_id', '=', three?.id ?? '')
        .executeTakeFirstOrThrow(),
    );
    expect(removal.before).toMatchObject({ pickId: expect.any(String), caption: null });
    // The removed pick's place (3) is taken again, so places never run out.
    const positions = await runWithTenant(a.id, () =>
      db
        .selectFrom('showcase_picks')
        .select(['record_id', 'position'])
        .where('dish_id', '=', dish)
        .execute(),
    );
    expect(positions.find((p) => p.record_id === four?.id)?.position).toBe(3);
  });

  it('shows another batch the photos and caption, unnamed without consent (J11.2, J11.3)', async () => {
    const seen = await showcase(newcomer);
    expect(seen.picks).toHaveLength(3);
    expect(seen.picks[0]).toMatchObject({
      caption: 'The flakiest lamination',
      name: null,
      batch: 'Batch of 2025',
      photos: [reviewed[0]?.photo],
    });
    // The batch's own students cook it alongside: the showcase is for later batches.
    expect((await showcase(reviewed[1]?.cookie ?? '')).picks).toHaveLength(0);
  });

  it('names a student only while they consent, and hides it at once when they stop (J11.3, J11.4)', async () => {
    const first = reviewed[0];
    const nameOf = async () =>
      (await showcase(newcomer)).picks.find((p) => p.photos.includes(first?.photo ?? ''))?.name;
    await call('POST', '/api/me/privacy/consents', first?.cookie ?? '', {
      purpose: 'showcase_name',
      on: true,
    });
    expect(await nameOf()).toBe('Synthetic Person');
    // Blocked (or leaving): unnamed while it lasts.
    const status = (value: 'blocked' | 'active') =>
      runWithTenant(a.id, () =>
        db
          .updateTable('users')
          .set({ status: value })
          .where('id', 'in', (eb) =>
            eb
              .selectFrom('work_records')
              .select('student_id')
              .where('id', '=', first?.id ?? ''),
          )
          .execute(),
      );
    await status('blocked');
    expect(await nameOf()).toBeNull();
    await status('active');
    expect(await nameOf()).toBe('Synthetic Person');
    await call('POST', '/api/me/privacy/consents', first?.cookie ?? '', {
      purpose: 'showcase_name',
      on: false,
    });
    expect(await nameOf()).toBeNull();
  });

  it('shows the photos only, never the rest of the record (J11.5)', async () => {
    const seen = await showcase(newcomer);
    const shown = seen.picks[0];
    const record = reviewed[0];
    expect((await call('GET', `/api/records/${record?.id}`, newcomer)).statusCode).toBe(404);
    expect((await call('GET', `/api/media/${record?.photo}`, newcomer)).statusCode).toBe(404);
    const photo = await call('GET', `/api/showcase/${shown?.id}/photos/${record?.photo}`, newcomer);
    expect(photo.statusCode).toBe(200);
    expect(photo.headers['content-type']).toBe('image/jpeg');
    // A student of the pick's own batch: not through this route either.
    expect(
      (
        await call(
          'GET',
          `/api/showcase/${shown?.id}/photos/${record?.photo}`,
          reviewed[2]?.cookie ?? '',
        )
      ).statusCode,
    ).toBe(404);
    // Another record's photo through a pick: refused.
    expect(
      (await call('GET', `/api/showcase/${shown?.id}/photos/${unreviewed.photo}`, newcomer))
        .statusCode,
    ).toBe(404);
  });

  it('loses the pick when its record is erased (J11.4)', async () => {
    const gone = reviewed[1];
    await runWithTenant(a.id, async () => {
      await db
        .deleteFrom('assessments')
        .where('record_id', '=', gone?.id ?? '')
        .execute();
      await db
        .deleteFrom('work_records')
        .where('id', '=', gone?.id ?? '')
        .execute();
    });
    const left = await runWithTenant(a.id, () =>
      db.selectFrom('showcase_picks').select('record_id').where('dish_id', '=', dish).execute(),
    );
    expect(left.map((p) => p.record_id)).not.toContain(gone?.id);
    expect((await showcase(newcomer)).picks).toHaveLength(2);
  });
});

describe('the principal’s showcase setting', () => {
  it('reads and changes how many picks a dish may have, audited; a professor cannot', async () => {
    expect((await call('GET', '/api/settings/showcase', boss)).json()).toEqual({ picksPerDish: 3 });
    expect(
      (await call('PUT', '/api/settings/showcase', teacher, { picksPerDish: 5 })).statusCode,
    ).toBe(403);
    expect(
      (await call('PUT', '/api/settings/showcase', boss, { picksPerDish: 0 })).statusCode,
    ).toBe(400);
    expect((await call('PUT', '/api/settings/showcase', boss, { picksPerDish: 5 })).json()).toEqual(
      {
        picksPerDish: 5,
      },
    );
    const audited = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('action', '=', 'settings.showcase_changed')
        .executeTakeFirstOrThrow(),
    );
    expect([audited.before, audited.after]).toEqual([{ picksPerDish: 3 }, { picksPerDish: 5 }]);
    await call('PUT', '/api/settings/showcase', boss, { picksPerDish: 3 });
  });
});
