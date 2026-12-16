// "Latest from the kitchens" (Kishan, 16 Dec 2026): the principal sees the newest dish photos of the
// whole college, a professor only those of the batches they teach, a student none.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { todayIn } from '../src/modules/sessions.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
let otherBoss: string;
const records: string[] = [];

const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object, on = a) =>
  app.inject(on.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const id = async (response: ReturnType<typeof call>) => (await response).json<{ id: string }>().id;
const latest = async (cookie: string, on = a) =>
  (await call('GET', '/api/photos/latest', cookie, undefined, on)).json<{
    photos: { recordId: string; dish: string; student: string; batch: string; takenAt: string }[];
  }>().photos;

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  boss = await strongSession(app, a, await newPerson(a, 'principal'));
  otherBoss = await strongSession(app, b, await newPerson(b, 'principal'));
  const professor = await newPerson(a, 'professor');
  teacher = await strongSession(app, a, professor);
  const programmeId = await id(
    call('POST', '/api/academic/programmes', boss, {
      name: 'Bachelor of Hotel Management',
      code: 'BHM',
      durationSemesters: 8,
    }),
  );
  const dishId = await id(
    call('POST', '/api/catalogue/dishes', boss, {
      code: `DP-${randomBytes(2).toString('hex')}`,
      name: 'Dal tadka',
      basePax: 4,
      lines: [],
    }),
  );
  // Two batches, each with today's practical and one student's sheet with a photo; the
  // professor teaches only the first. The second batch's photo is the newer.
  for (const [i, name] of ['2026 A', '2026 B'].entries()) {
    const batchId = await id(
      call('POST', '/api/academic/batches', boss, {
        programmeId,
        name,
        startYear: 2026,
        courseEndsOn: '2030-05-31',
      }),
    );
    if (i === 0)
      await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, {
        userId: professor.id,
      });
    const student = await newPerson(a, 'student');
    await call('POST', `/api/people/${student.id}/batch`, boss, { batchId });
    const sessionId = await id(
      call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId,
        scheduledOn: todayIn('Asia/Kolkata'),
        startTime: '08:00',
        dishIds: [dishId],
      }),
    );
    const cookie = (await signIn(app, a, student)).cookie;
    if (i === 0) pupil = cookie;
    const recordId = await id(call('POST', '/api/records', cookie, { sessionId, dishId }));
    records.push(recordId);
    await runWithTenant(a.id, () =>
      db
        .insertInto('media')
        .values({
          kind: 'dish_photo',
          entity_type: 'work_record',
          entity_id: recordId,
          object_key: `${a.id}/photos/${recordId}/screen.jpg`,
          content_type: 'image/jpeg',
          byte_size: 10,
          status: 'ready',
          created_at: new Date(Date.now() - (2 - i) * 60_000),
        })
        .execute(),
    );
  }
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J1.18 latest from the kitchens', () => {
  it('shows the principal every batch, the newest first', async () => {
    const photos = await latest(boss);
    expect(photos.map((p) => p.recordId)).toEqual([records[1], records[0]]);
    expect(photos[0]).toMatchObject({ dish: 'Dal tadka', batch: '2026 B' });
  });

  it('shows a professor only the batches they teach', async () => {
    expect((await latest(teacher)).map((p) => p.recordId)).toEqual([records[0]]);
  });

  it('shows a student nothing, and another college nothing', async () => {
    expect((await call('GET', '/api/photos/latest', pupil)).statusCode).toBe(403);
    expect(await latest(otherBoss, b)).toEqual([]);
  });
});

describe('J1.18 latest from the kitchens, at the edges', () => {
  it('never shows a photo taken down or deleted', async () => {
    await runWithTenant(a.id, () =>
      db
        .insertInto('media')
        .values(
          (['taken_down', 'deleted'] as const).map((status) => ({
            kind: 'dish_photo',
            entity_type: 'work_record',
            entity_id: records[1] ?? '',
            object_key: `${a.id}/photos/${randomBytes(4).toString('hex')}/screen.jpg`,
            content_type: 'image/jpeg',
            byte_size: 10,
            status,
          })),
        )
        .execute(),
    );
    expect((await latest(boss)).map((p) => p.recordId)).toEqual([records[1], records[0]]);
  });

  it('stops showing a professor a batch once they no longer teach it', async () => {
    const batch = await runWithTenant(a.id, () =>
      db
        .selectFrom('batch_members')
        .select(['batch_id', 'user_id'])
        .where('member_kind', '=', 'faculty')
        .where('left_on', 'is', null)
        .executeTakeFirstOrThrow(),
    );
    const removed = await call(
      'POST',
      `/api/academic/batches/${batch.batch_id}/faculty/${batch.user_id}/remove`,
      boss,
    );
    expect(removed.statusCode).toBe(200);
    expect(await latest(teacher)).toEqual([]);
  });
});
