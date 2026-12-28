// The sync rules of ADR-0004 (J5.6), on the server: a retry is never applied twice, the newest text
// wins and the other is kept, lines merge by id, a removal is a tombstone. Two "devices" here are
// two copies of the same record taken at different times, saved by the same student.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
import { realJpeg } from './real-jpeg.ts';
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
let pupil: string;
let units: Record<string, string> = {};
let dish = '';
let sessionId = '';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');

interface Line {
  id: string;
  ingredientId: string | null;
  ingredientName: string;
  quantity: number | null;
  unitId: string | null;
  miseEnPlace: string | null;
  isManual: boolean;
  version: number;
}
interface RecordCopy {
  method: string;
  methodVersion: number;
  notesVersion: number;
  lines: Line[];
  photos: { id: string }[];
  conflicts?: string[];
}

const read = async (id: string) =>
  (await call('GET', `/api/records/${id}`, pupil)).json<RecordCopy>();
const send = (l: Line, change: Partial<Line> = {}, edited = false) => ({
  id: l.id,
  ingredientId: l.ingredientId,
  ingredientName: l.ingredientName,
  quantity: l.quantity,
  unitId: l.unitId,
  miseEnPlace: l.miseEnPlace,
  isManual: l.isManual,
  version: l.version,
  ...change,
  edited,
});

/** A fresh draft record with the dish's three lines. */
async function freshRecord(): Promise<string> {
  const session = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId: batchOf,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  return (await call('POST', '/api/records', pupil, { sessionId: session, dishId: dish })).json<{
    id: string;
  }>().id;
}
let batchOf = '';

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, student] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'student'),
  ]);
  boss = await strongSession(app, a, principal);
  pupil = (await signIn(app, a, student)).cookie;
  const listed = (await call('GET', '/api/catalogue/units', boss)).json<
    { id: string; code: string }[]
  >();
  units = Object.fromEntries(listed.map((u) => [u.code, u.id]));
  const ingredient = async (name: string) =>
    (
      await call('POST', '/api/catalogue/ingredients', boss, { name, defaultUnitId: units.g })
    ).json<{ id: string }>().id;
  const [rice, ghee, salt] = await Promise.all([
    ingredient(`Rice ${tag()}`),
    ingredient(`Ghee ${tag()}`),
    ingredient(`Salt ${tag()}`),
  ]);
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `D-${tag()}`,
      name: `Pulao ${tag()}`,
      basePax: 4,
      lines: [
        { ingredientId: rice, quantity: 250, unitId: units.g },
        { ingredientId: ghee, quantity: 30, unitId: units.g },
        { ingredientId: salt, quantity: 5, unitId: units.g },
      ],
    })
  ).json<{ id: string }>().id;
  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: 'Hotel management',
      code: `P-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  const batch = (
    await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: 'A',
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    })
  ).json<{ id: string }>().id;
  batchOf = batch;
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values({ batch_id: batch, user_id: student.id, member_kind: 'student' })
      .execute(),
  );
  sessionId = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId: batch,
      scheduledOn: todayIn('Asia/Kolkata'),
      startTime: '08:00',
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/sessions/${sessionId}/upload-window`, boss, { minutes: 120 });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('rules 1 and 6: a retry is never applied twice; photos only add', () => {
  it('makes one photo however often the same one is sent', async () => {
    const id = (await call('POST', '/api/records', pupil, { sessionId, dishId: dish })).json<{
      id: string;
    }>().id;
    const bytes = await realJpeg(400, 300);
    const clientId = randomUUID();
    const ask = () =>
      call('POST', `/api/records/${id}/photos`, pupil, { byteSize: bytes.length, clientId });
    const first = await ask();
    const { upload } = first.json<{ upload: { url: string } }>();
    await app.inject(a.host, {
      method: 'PUT',
      url: upload.url,
      payload: bytes,
      headers: { 'content-type': 'image/jpeg' },
    });
    expect((await call('POST', `/api/media/${clientId}/uploaded`, pupil)).statusCode).toBe(200);
    // The answer was lost; the device sends everything again.
    const second = await ask();
    expect(second.json<{ mediaId: string; ready: boolean }>()).toMatchObject({
      mediaId: clientId,
      ready: true,
    });
    expect((await call('POST', `/api/media/${clientId}/uploaded`, pupil)).statusCode).toBe(200);
    expect((await read(id)).photos.map((p) => p.id)).toEqual([clientId]);
  });
});

describe('rule 4: the newest text wins and the other is kept', () => {
  it('keeps the replaced method as a revision and says so', async () => {
    const id = await freshRecord();
    const start = await read(id);
    // Device B saves first, from the same starting version.
    await call('PATCH', `/api/records/${id}`, pupil, {
      method: 'From the tablet.',
      baseVersions: { method: start.methodVersion },
    });
    // Device A saves later, still from the old version: its text wins, the tablet's is kept.
    const later = (
      await call('PATCH', `/api/records/${id}`, pupil, {
        method: 'From the phone.',
        baseVersions: { method: start.methodVersion },
      })
    ).json<RecordCopy>();
    expect(later).toMatchObject({ method: 'From the phone.', conflicts: ['method'] });
    const kept = await runWithTenant(a.id, () =>
      db
        .selectFrom('record_revisions')
        .select(['section', 'content', 'reason'])
        .where('record_id', '=', id)
        .execute(),
    );
    expect(kept).toEqual([{ section: 'method', content: 'From the tablet.', reason: 'conflict' }]);
    // A save from the version it has just seen is no conflict.
    const next = (
      await call('PATCH', `/api/records/${id}`, pupil, {
        method: 'From the phone, again.',
        baseVersions: { method: later.methodVersion },
      })
    ).json<RecordCopy>();
    expect(next.conflicts).toBeUndefined();
  });
});

/** New lines, as a device sends them: no id. */
const fresh = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    ingredientId: null,
    ingredientName: `Spice ${i}`,
    quantity: 1,
    unitId: units.g,
    miseEnPlace: null,
    isManual: true,
  }));

describe('limits a client cannot step past (review, 6 Dec 2026)', () => {
  it('keeps at most 20 conflict revisions of a section', async () => {
    const id = await freshRecord();
    const start = await read(id);
    // A client that always sends the first version makes a conflict on every save.
    for (let i = 0; i < 25; i++)
      await call('PATCH', `/api/records/${id}`, pupil, {
        method: `Save ${i}`,
        baseVersions: { method: start.methodVersion },
      });
    const kept = await runWithTenant(a.id, () =>
      db.selectFrom('record_revisions').select('content').where('record_id', '=', id).execute(),
    );
    expect(kept.length).toBeLessThanOrEqual(20);
    // The newest are the ones kept.
    expect(kept.map((r) => r.content)).toContain('Save 23');
  });

  it('refuses a table that would leave a record with over 200 lines, sent in pieces', async () => {
    const id = await freshRecord();
    // Knowing none of the three lines keeps them: 3 + 198 is too many.
    const more = await call('PUT', `/api/records/${id}/lines`, pupil, {
      knownIds: [],
      lines: fresh(198),
    });
    expect(more.statusCode).toBe(400);
    expect((await read(id)).lines).toHaveLength(3);
    // 3 + 197 is the limit.
    expect(
      (await call('PUT', `/api/records/${id}/lines`, pupil, { knownIds: [], lines: fresh(197) }))
        .statusCode,
    ).toBe(200);
  });
});

describe('rule 5: lines merge by id; a removal is a tombstone', () => {
  it('keeps edits to different lines from two devices, and lines one device never saw', async () => {
    const id = await freshRecord();
    const copy = (await read(id)).lines; // both devices start here
    const [l1, l2, l3] = copy;
    if (!l1 || !l2 || !l3) throw new Error('lines missing');
    const knownIds = copy.map((l) => l.id);
    // Device A changes line 1 and adds a fourth line.
    const a1 = await call('PUT', `/api/records/${id}/lines`, pupil, {
      knownIds,
      lines: [
        send(l1, { miseEnPlace: 'soaked 30 min' }, true),
        send(l2),
        send(l3),
        {
          ingredientId: null,
          ingredientName: `Saffron ${tag()}`,
          quantity: 1,
          unitId: units.g,
          miseEnPlace: null,
          isManual: true,
        },
      ],
    });
    expect(a1.statusCode).toBe(200);
    // Device B, from the old copy, changes line 2 and removes line 3.
    const b1 = await call('PUT', `/api/records/${id}/lines`, pupil, {
      knownIds,
      lines: [send(l1), send(l2, { miseEnPlace: 'clarified' }, true)],
    });
    expect(b1.statusCode).toBe(200);
    const merged = (await read(id)).lines;
    expect(merged.map((l) => l.miseEnPlace)).toEqual(['soaked 30 min', 'clarified', null]);
    expect(merged.map((l) => l.id)).not.toContain(l3.id);
    expect(merged).toHaveLength(3);
    // Device A, still showing line 3, edits it: it stays removed and the save still works.
    const a2 = await call('PUT', `/api/records/${id}/lines`, pupil, {
      knownIds: [...knownIds],
      lines: [send(l3, { quantity: 9 }, true)],
    });
    expect(a2.statusCode).toBe(200);
    expect((await read(id)).lines.map((l) => l.id)).not.toContain(l3.id);
  });
});

describe('review fixes: resends and lost answers', () => {
  it('keeps one copy of a new line however often the table is sent', async () => {
    const id = await freshRecord();
    const copy = (await read(id)).lines;
    const lineId = uuidv7();
    const table = {
      knownIds: copy.map((l) => l.id),
      lines: [
        ...copy.map((l) => send(l)),
        {
          id: lineId,
          ingredientId: null,
          ingredientName: `Mace ${tag()}`,
          quantity: 1,
          unitId: units.g,
          miseEnPlace: null,
          isManual: true,
        },
      ],
    };
    for (let i = 0; i < 3; i++)
      expect((await call('PUT', `/api/records/${id}/lines`, pupil, table)).statusCode).toBe(200);
    const lines = (await read(id)).lines;
    expect(lines.filter((l) => l.id === lineId)).toHaveLength(1);
    expect(lines).toHaveLength(copy.length + 1);
    // Another record's line id is not taken over.
    const other = await freshRecord();
    const theirs = (await read(other)).lines[0];
    const stolen = await call('PUT', `/api/records/${id}/lines`, pupil, {
      lines: [
        {
          id: theirs?.id,
          ingredientId: null,
          ingredientName: 'x',
          quantity: 1,
          unitId: units.g,
          miseEnPlace: null,
        },
      ],
    });
    expect(stolen.statusCode).toBe(400);
  });

  it('does not call a device its own conflict when an earlier answer was lost', async () => {
    const id = await freshRecord();
    const start = await read(id);
    // The first save reached the server, but the device never heard back.
    await call('PATCH', `/api/records/${id}`, pupil, {
      method: 'First words.',
      baseVersions: { method: start.methodVersion },
    });
    const again = (
      await call('PATCH', `/api/records/${id}`, pupil, {
        method: 'First words, and more.',
        baseVersions: { method: start.methodVersion },
        sentBefore: { method: createHash('sha256').update('First words.').digest('hex') },
      })
    ).json<RecordCopy>();
    expect(again.conflicts).toBeUndefined();
    expect(again.method).toBe('First words, and more.');
  });
});

describe('a submit replayed after the sheet came back (audit A21)', () => {
  it('refuses a submit sent from before the sheet was returned, and takes one sent after', async () => {
    const professor = await newPerson(a, 'professor');
    const teacher = await strongSession(app, a, professor);
    await call('POST', `/api/academic/batches/${batchOf}/faculty`, boss, { userId: professor.id });
    const id = await freshRecord();
    await call('PATCH', `/api/records/${id}`, pupil, { method: 'Wash, soak, cook.' });
    // Submitted, but the phone never heard back: it keeps the submit, made on a sheet never returned.
    const first = await call('POST', `/api/records/${id}/submit`, pupil, { returnedAt: null });
    expect(first.statusCode).toBe(200);
    expect(
      (await call('POST', `/api/records/${id}/return`, teacher, { note: 'Add the soaking time.' }))
        .statusCode,
    ).toBe(200);
    // The next morning the phone sends the submit again: the returned sheet stays with the student.
    const replay = await call('POST', `/api/records/${id}/submit`, pupil, { returnedAt: null });
    expect(replay.statusCode).toBe(409);
    expect(replay.json<{ error: string }>().error).toBe('stale');
    const now = (await call('GET', `/api/records/${id}`, pupil)).json<{
      status: string;
      returnedAt: string;
    }>();
    expect(now.status).toBe('draft');
    // Submitted from the returned sheet the student sees: taken.
    const again = await call('POST', `/api/records/${id}/submit`, pupil, {
      returnedAt: now.returnedAt,
    });
    expect(again.statusCode).toBe(200);
  });
});

describe('rule 4: the replaced text can be read and put back (audit A22)', () => {
  interface Revision {
    id: string;
    section: string;
    reason: string;
    content: string;
    createdAt: string;
  }
  it('lists the earlier text to the student and their professor, and puts one back keeping the other', async () => {
    const id = await freshRecord();
    const start = await read(id);
    await call('PATCH', `/api/records/${id}`, pupil, {
      method: 'The full method, from the tablet.',
      baseVersions: { method: start.methodVersion },
    });
    const phone = (
      await call('PATCH', `/api/records/${id}`, pupil, {
        method: 'Short.',
        baseVersions: { method: start.methodVersion },
      })
    ).json<RecordCopy>();
    expect(phone.conflicts).toEqual(['method']);
    const listed = await call('GET', `/api/records/${id}/revisions`, pupil);
    expect(listed.statusCode).toBe(200);
    const [kept] = listed.json<Revision[]>();
    expect(kept).toMatchObject({
      section: 'method',
      reason: 'conflict',
      content: 'The full method, from the tablet.',
    });
    // Their professor reads them; another student does not, nor a professor of another batch.
    const professor = await newPerson(a, 'professor');
    const teacher = await strongSession(app, a, professor);
    await call('POST', `/api/academic/batches/${batchOf}/faculty`, boss, { userId: professor.id });
    expect((await call('GET', `/api/records/${id}/revisions`, teacher)).statusCode).toBe(200);
    const other = await newPerson(a, 'student');
    const stranger = (await signIn(app, a, other)).cookie;
    expect((await call('GET', `/api/records/${id}/revisions`, stranger)).statusCode).toBe(404);
    const elsewhere = await strongSession(app, a, await newPerson(a, 'professor'));
    expect((await call('GET', `/api/records/${id}/revisions`, elsewhere)).statusCode).toBe(404);
    // Only the student puts one back, and only from the text they see now.
    const restore = (cookie: string, baseVersion: number) =>
      call('POST', `/api/records/${id}/revisions/${kept?.id}/restore`, cookie, { baseVersion });
    expect((await restore(teacher, phone.methodVersion)).statusCode).toBe(403);
    expect((await restore(pupil, start.methodVersion)).statusCode).toBe(409);
    const back = await restore(pupil, phone.methodVersion);
    expect(back.statusCode).toBe(200);
    expect(back.json<RecordCopy>()).toMatchObject({
      method: 'The full method, from the tablet.',
      methodVersion: phone.methodVersion + 1,
    });
    // The text it replaced is kept in its turn.
    const after = (await call('GET', `/api/records/${id}/revisions`, pupil)).json<Revision[]>();
    expect(after[0]).toMatchObject({ section: 'method', reason: 'restored', content: 'Short.' });
    // Another sheet's revision is not this sheet's to restore.
    const theirs = await freshRecord();
    expect(
      (
        await call('POST', `/api/records/${theirs}/revisions/${kept?.id}/restore`, pupil, {
          baseVersion: 1,
        })
      ).statusCode,
    ).toBe(404);
  });
});
