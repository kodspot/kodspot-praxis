// Dish photos on a record (J5.3, J5.4): upload, checking, no EXIF or GPS kept, the limit per dish,
// the upload window, who sees and changes them.
import { randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { QUEUES, runWithTenant, sql } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
import { incomingKey, keyFor } from '@praxis/storage';
import { syntheticJpeg } from '@praxis/storage/fixtures';
import sharp from 'sharp';
import { realJpeg } from './real-jpeg.ts';
import { MAX_UPLOAD_BYTES } from '../src/modules/photos.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
let teacher: string;
let pupil: string;
let classmate: string;
let dish = '';
let openSession = '';
let closedSession = '';
let batchOf = '';

/** A new open session today, so a test starts from records nobody has used. */
async function freshSession(): Promise<string> {
  const id = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId: batchOf,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/sessions/${id}/upload-window`, boss, { minutes: 120 });
  return id;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');
const DAY = 86_400_000;

/** EXIF with a GPS position, as a phone camera writes it. */
const exif = (() => {
  const body = Buffer.from('Exif\0\0GPSLatitude 15.85 N GPSLongitude 74.50 E', 'latin1');
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
})();
/** A phone photo with that EXIF, as the upload tests send it. */
const cameraJpeg = await realJpeg(800, 600, [exif]);

interface Photo {
  id: string;
  credit: string | null;
  late: boolean;
}

async function addPhoto(
  cookie: string,
  recordId: string,
  bytes: Buffer = cameraJpeg,
  more: object = {},
) {
  const asked = await call('POST', `/api/records/${recordId}/photos`, cookie, {
    byteSize: bytes.length,
    ...more,
  });
  if (asked.statusCode !== 200) return { asked };
  const { mediaId, upload } = asked.json<{ mediaId: string; upload: { url: string } }>();
  const sent = await app.inject(a.host, {
    method: 'PUT',
    url: upload.url,
    payload: bytes,
    headers: { 'content-type': 'image/jpeg' },
  });
  const done = await call('POST', `/api/media/${mediaId}/uploaded`, cookie);
  return { asked, sent, done, mediaId, url: upload.url };
}

const recordFor = async (cookie: string, sessionId: string) =>
  (await call('POST', '/api/records', cookie, { sessionId, dishId: dish })).json<{ id: string }>()
    .id;
const photosOn = async (cookie: string, id: string) =>
  (await call('GET', `/api/records/${id}`, cookie)).json<{ photos: Photo[] }>().photos;

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, professor, student, peer] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
  ]);
  [boss, teacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, professor),
  ]);
  [pupil, classmate] = await Promise.all([
    signIn(app, a, student).then((s) => s.cookie),
    signIn(app, a, peer).then((s) => s.cookie),
  ]);
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `D-${tag()}`,
      name: `Dal ${tag()}`,
      basePax: 4,
      lines: [],
    })
  ).json<{ id: string }>().id;
  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: 'Hotel management',
      code: `P-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  const batchId = (
    await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: 'A',
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    })
  ).json<{ id: string }>().id;
  batchOf = batchId;
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: professor.id });
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values([
        { batch_id: batchId, user_id: student.id, member_kind: 'student' },
        { batch_id: batchId, user_id: peer.id, member_kind: 'student' },
      ])
      .execute(),
  );
  const plan = async (scheduledOn: string) =>
    (
      await call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId,
        scheduledOn,
        startTime: '08:00',
        dishIds: [dish],
      })
    ).json<{ id: string }>().id;
  [openSession, closedSession] = await Promise.all([
    plan(todayIn('Asia/Kolkata')),
    plan(todayIn('Asia/Kolkata', new Date(Date.now() - DAY))),
  ]);
  await call('POST', `/api/sessions/${openSession}/upload-window`, boss, { minutes: 120 });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J5.3: photos', () => {
  it('keeps the picture without EXIF or GPS, with its credit, for those who may read the record', async () => {
    const id = await recordFor(pupil, openSession);
    const { done, mediaId } = await addPhoto(pupil, id, undefined, { credit: '  Chef Asha  ' });
    expect(done?.statusCode).toBe(200);
    expect(await photosOn(pupil, id)).toEqual([
      expect.objectContaining({ id: mediaId, credit: 'Chef Asha', late: false }),
    ]);
    const served = await call('GET', `/api/media/${mediaId}`, pupil);
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toBe('image/jpeg');
    expect(served.rawPayload.includes(Buffer.from('GPS'))).toBe(false);
    expect(served.rawPayload.includes(Buffer.from('Exif'))).toBe(false);
    expect((await call('GET', `/api/media/${mediaId}`, teacher)).statusCode).toBe(200);
    expect((await call('GET', `/api/media/${mediaId}`, classmate)).statusCode).toBe(404);
  });

  it('stores every photo compressed, with a small copy for lists, and removes both together', async () => {
    const id = await recordFor(pupil, openSession);
    const camera = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: { r: 90, g: 140, b: 60 } },
    })
      .jpeg({ quality: 100 })
      .toBuffer();
    const { done, mediaId } = await addPhoto(pupil, id, camera);
    expect(done?.statusCode).toBe(200);
    const photo = await call('GET', `/api/media/${mediaId}`, pupil);
    const thumb = await call('GET', `/api/media/${mediaId}?size=thumb`, pupil);
    const photoSize = await sharp(photo.rawPayload).metadata();
    const thumbSize = await sharp(thumb.rawPayload).metadata();
    expect([photoSize.width, photoSize.height]).toEqual([2048, 1365]);
    expect(Math.max(thumbSize.width ?? 0, thumbSize.height ?? 0)).toBe(640);
    expect(thumb.rawPayload.length).toBeLessThan(photo.rawPayload.length);
    expect(thumb.headers.etag).not.toBe(photo.headers.etag);
    // The small copy is guarded like the photo.
    expect((await call('GET', `/api/media/${mediaId}?size=thumb`, classmate)).statusCode).toBe(404);
    const key = await runWithTenant(a.id, () =>
      db
        .selectFrom('media')
        .select('object_key')
        .where('id', '=', mediaId ?? '')
        .executeTakeFirstOrThrow(),
    );
    const thumbFile = key.object_key.replace(/screen\.jpg$/, 'thumb.jpg');
    expect(await app.storage.get(thumbFile)).not.toBeNull();
    expect((await call('POST', `/api/media/${mediaId}/remove`, pupil)).statusCode).toBe(200);
    expect(await app.storage.get(key.object_key)).toBeNull();
    expect(await app.storage.get(thumbFile)).toBeNull();
  });

  it('refuses a renamed file that is not a JPEG, and a forged or expired upload address', async () => {
    const id = await recordFor(classmate, openSession);
    const { done } = await addPhoto(classmate, id, Buffer.from('<svg onload="alert(1)"/>'));
    expect(done?.statusCode).toBe(400);
    expect(await photosOn(classmate, id)).toEqual([]);
    // The upload itself is gone at once, not left for the bucket's 2-day rule.
    const refused = await addPhoto(classmate, id, Buffer.from('<svg onload="alert(1)"/>'));
    const row = await runWithTenant(a.id, () =>
      db
        .selectFrom('media')
        .select(['tenant_id', 'id'])
        .where('id', '=', refused.mediaId ?? '')
        .executeTakeFirstOrThrow(),
    );
    expect(await app.storage.get(incomingKey(row.tenant_id, row.id))).toBeNull();
    const asked = await call('POST', `/api/records/${id}/photos`, classmate, { byteSize: 100 });
    const { upload } = asked.json<{ upload: { url: string } }>();
    const forged = upload.url.replace(/token=[^&]+/, 'token=AAAA');
    const expired = upload.url.replace(/expires=\d+/, 'expires=1000');
    for (const url of [forged, expired]) {
      const sent = await app.inject(a.host, {
        method: 'PUT',
        url,
        payload: syntheticJpeg(10, 10),
        headers: { 'content-type': 'image/jpeg' },
      });
      expect(sent.statusCode).toBe(403);
    }
  });

  it('refuses a forged address before reading a byte, so it holds none of the upload budget (audit A37)', async () => {
    const id = await recordFor(classmate, openSession);
    const asked = await call('POST', `/api/records/${id}/photos`, classmate, { byteSize: 100 });
    const { upload } = asked.json<{ upload: { url: string } }>();
    // A body that never ends, as a script sending slowly: answered at once all the same.
    const endless = new PassThrough();
    endless.write(Buffer.alloc(1024, 0xff));
    const sent = await Promise.race([
      app.inject(a.host, {
        method: 'PUT',
        url: upload.url.replace(/token=[^&]+/, 'token=AAAA'),
        payload: endless,
        headers: { 'content-type': 'image/jpeg' },
      }),
      new Promise<'still reading'>((done) => setTimeout(() => done('still reading'), 3_000)),
    ]);
    endless.destroy();
    expect(sent === 'still reading' ? sent : sent.statusCode).toBe(403);
    // Declared too large: refused before reading too.
    const big = await app.inject(a.host, {
      method: 'PUT',
      url: upload.url,
      payload: Buffer.alloc(16),
      headers: { 'content-type': 'image/jpeg', 'content-length': String(MAX_UPLOAD_BYTES + 1) },
    });
    expect(big.statusCode).toBe(413);
  });

  it('refuses a photo over the upload limit (25 MB), asked for or sent (ASVS V5.2.1)', async () => {
    const id = await recordFor(classmate, openSession);
    const tooBig = await call('POST', `/api/records/${id}/photos`, classmate, {
      byteSize: MAX_UPLOAD_BYTES + 1,
    });
    expect(tooBig.statusCode).toBe(400);
    // Asked for small, sent large: cut off while it streams in.
    const asked = await call('POST', `/api/records/${id}/photos`, classmate, { byteSize: 100 });
    const { upload } = asked.json<{ upload: { url: string } }>();
    const sent = await app.inject(a.host, {
      method: 'PUT',
      url: upload.url,
      payload: Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0xff),
      headers: { 'content-type': 'image/jpeg' },
    });
    expect(sent.statusCode).toBe(413);
    expect(await photosOn(classmate, id)).toEqual([]);
  });

  it('holds to the college limit per dish', async () => {
    await runWithTenant(a.id, () =>
      db
        .insertInto('tenant_settings')
        .values({ key: 'records.photos_per_dish', value: JSON.stringify(2) })
        .execute(),
    );
    try {
      const id = await recordFor(pupil, openSession);
      // One photo is already there from the first test.
      expect((await addPhoto(pupil, id)).done?.statusCode).toBe(200);
      const third = await addPhoto(pupil, id);
      expect(third.asked.statusCode).toBe(409);
      expect(third.asked.json<{ error: string }>().error).toBe('photo_limit');
    } finally {
      await runWithTenant(a.id, () =>
        db.deleteFrom('tenant_settings').where('key', '=', 'records.photos_per_dish').execute(),
      );
    }
  });

  it('lets only the student change their photos, and only while the record is a draft', async () => {
    const id = await recordFor(classmate, openSession);
    expect(
      (await call('POST', `/api/records/${id}/photos`, pupil, { byteSize: 10 })).statusCode,
    ).toBe(404);
    expect(
      (await call('POST', `/api/records/${id}/photos`, teacher, { byteSize: 10 })).statusCode,
    ).toBe(403);
    const { mediaId } = await addPhoto(classmate, id);
    expect((await call('POST', `/api/media/${mediaId}/remove`, pupil)).statusCode).toBe(404);
    expect((await call('POST', `/api/media/${mediaId}/remove`, classmate)).statusCode).toBe(200);
    expect(await photosOn(classmate, id)).toEqual([]);
    expect((await call('GET', `/api/media/${mediaId}`, classmate)).statusCode).toBe(404);
    const kept = (await addPhoto(classmate, id)).mediaId;
    await runWithTenant(a.id, () =>
      db.updateTable('work_records').set({ status: 'submitted' }).where('id', '=', id).execute(),
    );
    expect(
      (await call('POST', `/api/records/${id}/photos`, classmate, { byteSize: 10 })).statusCode,
    ).toBe(409);
    expect((await call('POST', `/api/media/${kept}/remove`, classmate)).statusCode).toBe(409);
  });
});

describe('J5.4: the upload window', () => {
  it('refuses a photo after it closes, but takes one taken inside it and flags it late', async () => {
    const id = await recordFor(pupil, closedSession);
    const now = await addPhoto(pupil, id);
    expect(now.asked.statusCode).toBe(409);
    expect(now.asked.json<{ error: string }>().error).toBe('window_closed');
    // Taken at 09:00 that day (03:30 UTC), inside the 08:00 to 11:00 window, synced today.
    const day = todayIn('Asia/Kolkata', new Date(Date.now() - DAY));
    const inside = await addPhoto(pupil, id, undefined, { capturedAt: `${day}T03:30:00.000Z` });
    expect(inside.done?.statusCode).toBe(200);
    expect(await photosOn(pupil, id)).toEqual([expect.objectContaining({ late: true })]);
  });
});

describe('review fixes', () => {
  it('refuses a photo on a submitted record, also one asked for before it was submitted', async () => {
    const id = await recordFor(classmate, await freshSession());
    const bytes = await realJpeg(300, 200);
    const clientId = uuidv7();
    const asked = await call('POST', `/api/records/${id}/photos`, classmate, {
      byteSize: bytes.length,
      clientId,
    });
    const { upload } = asked.json<{ upload: { url: string } }>();
    await app.inject(a.host, {
      method: 'PUT',
      url: upload.url,
      payload: bytes,
      headers: { 'content-type': 'image/jpeg' },
    });
    await runWithTenant(a.id, () =>
      db.updateTable('work_records').set({ status: 'submitted' }).where('id', '=', id).execute(),
    );
    expect((await call('POST', `/api/media/${clientId}/uploaded`, classmate)).statusCode).toBe(409);
    expect(
      (
        await call('POST', `/api/records/${id}/photos`, classmate, {
          byteSize: bytes.length,
          clientId,
        })
      ).statusCode,
    ).toBe(409);
  });

  it('answers the same photo sent twice at once without an error', async () => {
    const id = await recordFor(pupil, openSession);
    const clientId = uuidv7();
    const both = await Promise.all(
      [1, 2].map(() =>
        call('POST', `/api/records/${id}/photos`, pupil, { byteSize: 100, clientId }),
      ),
    );
    expect(both.map((r) => r.statusCode)).toEqual([200, 200]);
    const rows = await runWithTenant(a.id, () =>
      db.selectFrom('media').select('id').where('id', '=', clientId).execute(),
    );
    expect(rows).toHaveLength(1);
  });

  it('stops counting an upload that was never finished once its address has expired', async () => {
    await runWithTenant(a.id, () =>
      db
        .insertInto('tenant_settings')
        .values({ key: 'records.photos_per_dish', value: JSON.stringify(1) })
        .execute(),
    );
    try {
      const id = await recordFor(pupil, await freshSession());
      const fresh = await call('POST', `/api/records/${id}/photos`, pupil, {
        byteSize: 100,
        clientId: uuidv7(),
      });
      // A second is refused while the abandoned first is recent...
      const blocked = await call('POST', `/api/records/${id}/photos`, pupil, {
        byteSize: 100,
        clientId: uuidv7(),
      });
      expect(blocked.statusCode).toBe(409);
      const abandoned = fresh.json<{ mediaId: string }>().mediaId;
      // ...and allowed once it is old.
      await runWithTenant(a.id, async () => {
        await db
          .updateTable('media')
          .set({ created_at: new Date(Date.now() - 3_600_000) })
          .where('id', '=', abandoned)
          .execute();
        await db
          .updateTable('media')
          .set({ status: 'deleted' })
          .where('entity_id', '=', id)
          .where('status', '=', 'ready')
          .execute();
      });
      expect(
        (
          await call('POST', `/api/records/${id}/photos`, pupil, {
            byteSize: 100,
            clientId: uuidv7(),
          })
        ).statusCode,
      ).toBe(200);
    } finally {
      await runWithTenant(a.id, () =>
        db.deleteFrom('tenant_settings').where('key', '=', 'records.photos_per_dish').execute(),
      );
    }
  });

  it('counts an expired upload again when it is asked for again, within the limit', async () => {
    await runWithTenant(a.id, () =>
      db
        .insertInto('tenant_settings')
        .values({ key: 'records.photos_per_dish', value: JSON.stringify(1) })
        .execute(),
    );
    try {
      const id = await recordFor(pupil, await freshSession());
      const abandoned = uuidv7();
      await call('POST', `/api/records/${id}/photos`, pupil, {
        byteSize: 100,
        clientId: abandoned,
      });
      await runWithTenant(a.id, () =>
        db
          .updateTable('media')
          .set({ created_at: new Date(Date.now() - 3_600_000) })
          .where('id', '=', abandoned)
          .execute(),
      );
      // The expired one stopped counting, so another fills the dish...
      const other = uuidv7();
      const second = await call('POST', `/api/records/${id}/photos`, pupil, {
        byteSize: 100,
        clientId: other,
      });
      expect(second.statusCode).toBe(200);
      // ...and asking for the expired one again does not take it past the limit.
      const again = await call('POST', `/api/records/${id}/photos`, pupil, {
        byteSize: 100,
        clientId: abandoned,
      });
      expect(again.statusCode).toBe(409);
      expect(again.json<{ error: string }>().error).toBe('photo_limit');
    } finally {
      await runWithTenant(a.id, () =>
        db.deleteFrom('tenant_settings').where('key', '=', 'records.photos_per_dish').execute(),
      );
    }
  });

  it('answers a kept photo as kept, even after the record was submitted elsewhere', async () => {
    const id = await recordFor(classmate, await freshSession());
    const clientId = uuidv7();
    const { done } = await addPhoto(classmate, id, await realJpeg(300, 200), { clientId });
    expect(done?.statusCode).toBe(200);
    await runWithTenant(a.id, () =>
      db.updateTable('work_records').set({ status: 'submitted' }).where('id', '=', id).execute(),
    );
    const again = await call('POST', `/api/records/${id}/photos`, classmate, {
      byteSize: 100,
      clientId,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json<{ ready: boolean }>().ready).toBe(true);
  });

  it('serves photos to be checked every time, and answers 304 when unchanged', async () => {
    const id = await recordFor(pupil, openSession);
    const { mediaId } = await addPhoto(pupil, id);
    const first = await call('GET', `/api/media/${mediaId}`, pupil);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    const etag = String(first.headers.etag);
    const again = await app.inject(a.host, {
      method: 'GET',
      url: `/api/media/${mediaId}`,
      cookie: pupil,
      headers: { 'if-none-match': etag },
    });
    expect(again.statusCode).toBe(304);
  });

  it('refuses a JPEG body anywhere but the upload address', async () => {
    const sent = await app.inject(a.host, {
      method: 'POST',
      url: '/api/sessions',
      cookie: boss,
      payload: syntheticJpeg(10, 10),
      headers: { 'content-type': 'image/jpeg' },
    });
    expect(sent.statusCode).toBe(415);
  });
});

describe('files and locks (audit A92, A94)', () => {
  it('keeps a photo under a key the server made, never one built from the device’s id', async () => {
    const id = await recordFor(pupil, openSession);
    const clientId = uuidv7();
    const { mediaId, done } = await addPhoto(pupil, id, cameraJpeg, { clientId });
    expect(mediaId).toBe(clientId);
    expect(done?.statusCode).toBe(200);
    const row = await runWithTenant(a.id, () =>
      db
        .selectFrom('media')
        .select('object_key')
        .where('id', '=', clientId)
        .executeTakeFirstOrThrow(),
    );
    expect(row.object_key).not.toContain(clientId);
    expect(await app.storage.get(row.object_key)).not.toBeNull();
    // Asked again with the same id after a lost answer: the same photo, already kept.
    const again = await call('POST', `/api/records/${id}/photos`, pupil, {
      byteSize: cameraJpeg.length,
      clientId,
    });
    expect(again.json()).toMatchObject({ mediaId: clientId, ready: true });
  });

  it('writes the finished photo to storage before locking the record and the photo', async () => {
    const id = await recordFor(pupil, openSession);
    const locked: boolean[] = [];
    const put = app.storage.put.bind(app.storage);
    const spy = vi.spyOn(app.storage, 'put').mockImplementation(async (key, bytes) => {
      const media = /\/photos\/[^/]+\/screen\.jpg$/.test(key)
        ? await platformDb
            .selectFrom('media')
            .select('id')
            .where('object_key', '=', key)
            .executeTakeFirst()
        : undefined;
      if (media)
        locked.push(
          await sql`select id from media where id = ${media.id} for update nowait`
            .execute(platformDb)
            .then(() => false)
            .catch(() => true),
        );
      await put(key, bytes);
    });
    try {
      const { done } = await addPhoto(pupil, id);
      expect(done?.statusCode).toBe(200);
    } finally {
      spy.mockRestore();
    }
    expect(locked).toEqual([false]);
  });
  it('keeps the files of a photo whose save the database applied though its answer was lost (review of A92)', async () => {
    const id = await recordFor(pupil, await freshSession());
    const transaction = db.transaction.bind(db);
    let lost = false;
    const spy = vi.spyOn(db, 'transaction').mockImplementation(() => {
      const builder = transaction();
      const execute = builder.execute.bind(builder);
      return Object.assign(builder, {
        execute: async (work: Parameters<typeof execute>[0]) => {
          const result = await execute(work);
          if (!lost && result === 'ready') {
            lost = true;
            throw new Error('The connection dropped after the commit.');
          }
          return result;
        },
      });
    });
    let added: Awaited<ReturnType<typeof addPhoto>> | undefined;
    try {
      added = await addPhoto(pupil, id);
    } finally {
      spy.mockRestore();
    }
    const { done, mediaId } = added ?? {};
    expect(lost).toBe(true);
    expect(done?.statusCode).toBe(500);
    const row = await runWithTenant(a.id, () =>
      db
        .selectFrom('media')
        .select(['status', 'object_key'])
        .where('id', '=', mediaId ?? '')
        .executeTakeFirstOrThrow(),
    );
    expect(row.status).toBe('ready');
    expect(await app.storage.get(row.object_key)).not.toBeNull();
    // The phone's retry finds it kept.
    expect((await call('POST', `/api/media/${mediaId}/uploaded`, pupil)).statusCode).toBe(200);
  });
});

describe('take-down (SECURITY.md section 7, audit A35)', () => {
  it('lets the batch’s professor or the principal take down a photo on a signed-off record, with a reason: files gone, journals made again, audited, the student told', async () => {
    const id = await recordFor(classmate, await freshSession());
    const { mediaId = '' } = await addPhoto(classmate, id);
    const other = (await addPhoto(classmate, id)).mediaId ?? '';
    const media = await runWithTenant(a.id, async () => {
      await db
        .updateTable('work_records')
        .set({ status: 'reviewed' })
        .where('id', '=', id)
        .execute();
      return await db
        .selectFrom('media')
        .select('object_key')
        .where('id', '=', mediaId)
        .executeTakeFirstOrThrow();
    });
    // A journal already made with the record in it.
    const journal = await runWithTenant(a.id, async () => {
      const fileId = uuidv7();
      const key = keyFor('pdf_export', a.id, fileId, 'journal');
      await app.storage.put(key, Buffer.from('%PDF'));
      await db
        .insertInto('media')
        .values({
          id: fileId,
          kind: 'pdf_export',
          object_key: key,
          content_type: 'application/pdf',
          byte_size: 4,
          status: 'ready',
        })
        .execute();
      const owner = (
        await db
          .selectFrom('work_records')
          .select('student_id')
          .where('id', '=', id)
          .executeTakeFirstOrThrow()
      ).student_id;
      const made = await db
        .insertInto('pdf_exports')
        .values({
          user_id: owner,
          template_key: 'mise',
          status: 'ready',
          media_id: fileId,
          expires_at: new Date(Date.now() + 30 * DAY),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      // And a bundle of the student's data, ready to download.
      await db
        .insertInto('rights_requests')
        .values({
          user_id: owner,
          raised_by: owner,
          type: 'access',
          details: 'A copy of my data, please.',
          due_at: new Date(Date.now() + 90 * DAY),
          bundle_status: 'ready',
          bundle_media_id: fileId,
          bundle_expires_at: new Date(Date.now() + 7 * DAY),
        })
        .execute();
      await db
        .insertInto('pdf_export_items')
        .values({ export_id: made.id, record_id: id, position: 0 })
        .execute();
      return made.id;
    });
    const takeDown = (cookie: string, photo: string, reason?: string) =>
      call('POST', `/api/media/${photo}/take-down`, cookie, reason === undefined ? {} : { reason });
    const reason = 'A classmate’s face is in the picture.';
    // Not the student (theirs or not), not a professor of another batch, never without a reason.
    expect((await takeDown(classmate, mediaId, reason)).statusCode).toBe(403);
    expect((await takeDown(pupil, mediaId, reason)).statusCode).toBe(403);
    const stranger = await strongSession(app, a, await newPerson(a, 'professor'));
    expect((await takeDown(stranger, mediaId, reason)).statusCode).toBe(404);
    expect((await takeDown(teacher, mediaId)).statusCode).toBe(400);
    expect((await takeDown(teacher, mediaId, reason)).statusCode).toBe(200);
    // Gone from every screen, its files removed, the row kept as taken down.
    expect((await call('GET', `/api/media/${mediaId}`, teacher)).statusCode).toBe(404);
    expect((await photosOn(classmate, id)).map((p) => p.id)).toEqual([other]);
    expect(await app.storage.get(media.object_key)).toBeNull();
    expect(await app.storage.get(media.object_key.replace(/screen\.jpg$/, 'thumb.jpg'))).toBeNull();
    const after = await runWithTenant(a.id, async () => ({
      media: await db
        .selectFrom('media')
        .select('status')
        .where('id', '=', mediaId)
        .executeTakeFirstOrThrow(),
      history: await db
        .selectFrom('status_events')
        .select(['from_status', 'to_status', 'reason'])
        .where('entity_id', '=', mediaId)
        .where('to_status', '=', 'taken_down')
        .execute(),
      audit: await db
        .selectFrom('audit_log')
        .select(['after'])
        .where('entity_id', '=', mediaId)
        .where('action', '=', 'photo.taken_down')
        .execute(),
      told: await db
        .selectFrom('notifications as n')
        .innerJoin('work_records as r', 'r.student_id', 'n.user_id')
        .select(['n.type', 'n.body', 'n.link'])
        .where('r.id', '=', id)
        .where('n.type', '=', 'photo_taken_down')
        .execute(),
      journal: await db
        .selectFrom('pdf_exports')
        .select('expires_at')
        .where('id', '=', journal)
        .executeTakeFirstOrThrow(),
    }));
    expect(after.media.status).toBe('taken_down');
    expect(after.history).toEqual([{ from_status: 'ready', to_status: 'taken_down', reason }]);
    expect(after.audit).toEqual([{ after: { recordId: id, reason } }]);
    expect(after.told).toEqual([
      { type: 'photo_taken_down', body: reason, link: `/records/${id}` },
    ]);
    // The journal that printed it can no longer be downloaded: it is made again without it.
    expect(after.journal.expires_at?.getTime()).toBeLessThanOrEqual(Date.now());
    // Nor does its file, or a bundle of the student's data already made, hand the photo out: the
    // bundle is being made again.
    const kept = await runWithTenant(a.id, () =>
      db
        .selectFrom('pdf_exports as e')
        .innerJoin('media as m', 'm.id', 'e.media_id')
        .innerJoin('rights_requests as r', 'r.user_id', 'e.user_id')
        .select(['m.delete_after', 'r.id', 'r.bundle_status', 'r.bundle_media_id'])
        .where('e.id', '=', journal)
        .where('r.type', '=', 'access')
        .executeTakeFirstOrThrow(),
    );
    expect(kept.delete_after?.getTime()).toBeLessThanOrEqual(Date.now());
    expect(kept).toMatchObject({ bundle_status: 'pending', bundle_media_id: null });
    expect(await app.queue.findJobs(QUEUES.bundle, { data: { requestId: kept.id } })).toHaveLength(
      1,
    );
    // Once: it is no longer there to take down. The principal may take down any photo.
    expect((await takeDown(teacher, mediaId, reason)).statusCode).toBe(404);
    expect((await takeDown(boss, other, reason)).statusCode).toBe(200);
    expect(await photosOn(classmate, id)).toEqual([]);
  });
});
