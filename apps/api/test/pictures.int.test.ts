// Pictures (Kishan, 9 Dec 2026): an avatar, or a photo with its own consent (a parent's letter
// for a student under 18), as the principal allows; shown only to who may see the person.
import { runWithTenant, sql } from '@praxis/db';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runRetention } from '../../worker/src/erasure.ts';
import { todayIn } from '../src/modules/sessions.ts';
import { readyProfilePhotos } from '../src/pictures.ts';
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
let batchId: string;

type Picture = {
  mode: string;
  avatar: string | null;
  hasPhoto: boolean;
  shown: { avatar: string | null; photoId: string | null };
  consent: { on: boolean; locked: boolean };
};

const call = (
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  url: string,
  cookie: string,
  payload?: object,
) => app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });

const jpeg = async (width = 900, height = 600) =>
  (
    await sharp({ create: { width, height, channels: 3, background: '#c63' } })
      .withMetadata({ exif: { IFD0: { Artist: 'Should not survive' } } })
      .jpeg()
      .toBuffer()
  ).toString('base64');

const mode = (value: string) => call('PUT', '/api/settings/pictures', boss, { mode: value });
const consent = (cookie: string, on: boolean) =>
  call('POST', '/api/me/privacy/consents', cookie, { purpose: 'profile_photo', on });

async function studentIn(batch: string | null) {
  const person = await newPerson(a, 'student');
  if (batch)
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({ batch_id: batch, user_id: person.id, member_kind: 'student' })
        .execute(),
    );
  return { person, cookie: (await signIn(app, a, person)).cookie };
}

async function teacherOf(batch: string | null): Promise<{ person: Person; cookie: string }> {
  const person = await newPerson(a, 'professor');
  if (batch)
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({ batch_id: batch, user_id: person.id, member_kind: 'faculty' })
        .execute(),
    );
  return { person, cookie: await strongSession(app, a, person) };
}

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  boss = await strongSession(app, a, await newPerson(a, 'principal'));
  // These tests prove the parent-letter rule (J1.8), which is a college setting since Phase 17c.
  const letter = await app.inject(a.host, {
    method: 'PUT',
    url: '/api/settings/minors',
    cookie: boss,
    payload: { parentLetter: true },
  });
  if (letter.statusCode !== 200) throw new Error(`Setting failed: ${letter.body}`);
  const programme = await app.inject(a.host, {
    method: 'POST',
    url: '/api/academic/programmes',
    cookie: boss,
    payload: { name: 'Bachelor of Hotel Management', code: 'BHM', durationSemesters: 8 },
  });
  const batch = await app.inject(a.host, {
    method: 'POST',
    url: '/api/academic/batches',
    cookie: boss,
    payload: {
      programmeId: programme.json<{ id: string }>().id,
      name: '2026 A',
      startYear: 2026,
      courseEndsOn: '2030-05-31',
    },
  });
  batchId = batch.json<{ id: string }>().id;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('avatars', () => {
  it('lets a person pick one from the set, shown everywhere they are', async () => {
    const { person, cookie } = await studentIn(batchId);
    expect((await call('GET', '/api/me/picture', cookie)).json<Picture>()).toEqual({
      mode: 'avatars_and_photo',
      avatar: null,
      hasPhoto: false,
      shown: { avatar: null, photoId: null },
      consent: { on: false, locked: false },
    });
    expect(
      (await call('PUT', '/api/me/picture/avatar', cookie, { avatar: 'lion' })).statusCode,
    ).toBe(400);
    const picked = await call('PUT', '/api/me/picture/avatar', cookie, { avatar: 'curry' });
    expect(picked.json<Picture>().shown).toEqual({ avatar: 'curry', photoId: null });
    expect((await call('GET', '/api/me', cookie)).json<{ picture: unknown }>().picture).toEqual({
      avatar: 'curry',
      photoId: null,
    });
    const listed = (await call('GET', '/api/people', boss))
      .json<{ items: { id: string; picture: unknown }[] }>()
      .items.find((x) => x.id === person.id);
    expect(listed?.picture).toEqual({ avatar: 'curry', photoId: null });
  });
});

describe('a photo of the person', () => {
  it('needs the person’s consent, keeps one clean square, and replaces the last', async () => {
    const { person, cookie } = await studentIn(batchId);
    const refused = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    expect(refused.statusCode).toBe(403);
    expect(refused.json<{ error: string }>().error).toBe('consent_required');

    expect((await consent(cookie, true)).statusCode).toBe(200);
    const first = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    expect(first.statusCode).toBe(200);
    const firstId = first.json<Picture>().shown.photoId;
    expect(firstId).not.toBeNull();
    const own = await call('GET', '/api/me/picture/photo', cookie);
    expect(own.headers['content-type']).toBe('image/jpeg');
    const meta = await sharp(own.rawPayload).metadata();
    expect([meta.width, meta.height, meta.exif]).toEqual([512, 512, undefined]);
    const firstKey = await runWithTenant(a.id, () =>
      db
        .selectFrom('media')
        .select('object_key')
        .where('id', '=', firstId ?? '')
        .executeTakeFirstOrThrow(),
    );

    const second = await call('PUT', '/api/me/picture/photo', cookie, {
      jpeg: await jpeg(600, 900),
    });
    expect(second.json<Picture>().shown.photoId).not.toBe(firstId);
    expect(await app.storage.get(firstKey.object_key)).toBeNull();
    const kept = await runWithTenant(a.id, () =>
      db
        .selectFrom('media')
        .select('id')
        .where('kind', '=', 'profile_photo')
        .where('owner_user_id', '=', person.id)
        .execute(),
    );
    expect(kept).toHaveLength(1);
    expect(
      (await call('PUT', '/api/me/picture/photo', cookie, { jpeg: 'bm90IGEgcGhvdG8=' })).statusCode,
    ).toBe(400);
    // Removed by the person: the row and the file go at once.
    const secondId = second.json<Picture>().shown.photoId ?? '';
    const secondKey = (
      await runWithTenant(a.id, () =>
        db
          .selectFrom('media')
          .select('object_key')
          .where('id', '=', secondId)
          .executeTakeFirstOrThrow(),
      )
    ).object_key;
    const removed = await call('POST', '/api/me/picture/photo/remove', cookie);
    expect(removed.json<Picture>()).toMatchObject({ hasPhoto: false, shown: { photoId: null } });
    expect(await app.storage.get(secondKey)).toBeNull();
  });

  it('shows to the principal and the student’s professor, to no one else', async () => {
    const learner = await studentIn(batchId);
    await consent(learner.cookie, true);
    await call('PUT', '/api/me/picture/photo', learner.cookie, { jpeg: await jpeg() });
    const url = `/api/people/${learner.person.id}/photo`;
    expect((await call('GET', url, boss)).statusCode).toBe(200);
    const teacher = await teacherOf(batchId);
    expect((await call('GET', url, teacher.cookie)).statusCode).toBe(200);
    const stranger = await teacherOf(null);
    expect((await call('GET', url, stranger.cookie)).statusCode).toBe(404);
    const classmate = await studentIn(batchId);
    expect((await call('GET', url, classmate.cookie)).statusCode).toBe(403);
  });

  it('goes from every screen at once when consent is withdrawn, and the night removes the file', async () => {
    const { person, cookie } = await studentIn(batchId);
    await consent(cookie, true);
    const set = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    const photoId = set.json<Picture>().shown.photoId ?? '';
    const key = (
      await runWithTenant(a.id, () =>
        db
          .selectFrom('media')
          .select('object_key')
          .where('id', '=', photoId)
          .executeTakeFirstOrThrow(),
      )
    ).object_key;
    await consent(cookie, false);
    expect((await call('GET', '/api/me/picture', cookie)).json<Picture>().shown.photoId).toBeNull();
    expect((await call('GET', `/api/people/${person.id}/photo`, boss)).statusCode).toBe(404);
    await runWithTenant(a.id, () => runRetention({ db, storage: app.storage }, new Date()));
    expect(await app.storage.get(key)).toBeNull();
    const rows = await runWithTenant(a.id, () =>
      db.selectFrom('media').select('id').where('id', '=', photoId).execute(),
    );
    expect(rows).toEqual([]);
  });

  it('waits for a parent’s letter for a student under 18', async () => {
    const { person, cookie } = await studentIn(batchId);
    const sixteen = new Date();
    sixteen.setUTCFullYear(sixteen.getUTCFullYear() - 16);
    await runWithTenant(a.id, () =>
      db
        .updateTable('users')
        .set({ date_of_birth: sixteen.toISOString().slice(0, 10) })
        .where('id', '=', person.id)
        .execute(),
    );
    expect((await call('GET', '/api/me/picture', cookie)).json<Picture>().consent).toEqual({
      on: false,
      locked: true,
    });
    expect((await consent(cookie, true)).statusCode).toBe(403);
    const letter = await call('POST', `/api/people/${person.id}/parent-letter`, boss, {
      letterOn: new Date().toISOString().slice(0, 10),
      verified: true,
      purposes: [{ purpose: 'profile_photo', given: true }],
    });
    expect(letter.statusCode).toBe(200);
    // The parent's letter is enough; the student may still switch it off.
    const now = (await call('GET', '/api/me/picture', cookie)).json<Picture>();
    expect(now.consent).toEqual({ on: true, locked: false });
    const saved = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    expect(saved.json<Picture>().shown.photoId).not.toBeNull();
  });
});

describe('what the principal allows', () => {
  it('avatars only, photos only, or both; refused writes for what is not offered; audited', async () => {
    const { cookie } = await studentIn(batchId);
    await call('PUT', '/api/me/picture/avatar', cookie, { avatar: 'lemon' });
    await consent(cookie, true);
    await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    try {
      expect((await mode('avatars')).statusCode).toBe(200);
      let view = (await call('GET', '/api/me/picture', cookie)).json<Picture>();
      expect(view.shown).toEqual({ avatar: 'lemon', photoId: null });
      expect((await call('GET', '/api/me/picture/photo', cookie)).statusCode).toBe(404);
      expect(
        (await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() })).statusCode,
      ).toBe(409);

      await mode('photo');
      view = (await call('GET', '/api/me/picture', cookie)).json<Picture>();
      expect(view.shown.avatar).toBeNull();
      expect(view.shown.photoId).not.toBeNull();
      expect(view.avatar).toBe('lemon');
      expect(
        (await call('PUT', '/api/me/picture/avatar', cookie, { avatar: 'cake' })).statusCode,
      ).toBe(409);
    } finally {
      await mode('avatars_and_photo');
    }
    const teacher = await teacherOf(null);
    expect(
      (await call('PUT', '/api/settings/pictures', teacher.cookie, { mode: 'photo' })).statusCode,
    ).toBe(403);
    const audited = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('action')
        .where('action', 'in', [
          'settings.pictures_changed',
          'picture.photo_set',
          'picture.avatar_changed',
        ])
        .execute(),
    );
    expect(new Set(audited.map((r) => r.action))).toEqual(
      new Set(['settings.pictures_changed', 'picture.photo_set', 'picture.avatar_changed']),
    );
  });
});

// Review of 0B-r, round 1.
const ageOf = async (personId: string, years: number) => {
  const born = new Date();
  born.setUTCFullYear(born.getUTCFullYear() - years);
  await runWithTenant(a.id, () =>
    db
      .updateTable('users')
      .set({ date_of_birth: born.toISOString().slice(0, 10) })
      .where('id', '=', personId)
      .execute(),
  );
};
const photoRow = (id: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('media')
      .select(['status', 'delete_after', 'object_key'])
      .where('id', '=', id)
      .executeTakeFirst(),
  );
const statusTrail = (id: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('status_events')
      .select(['from_status', 'to_status'])
      .where('entity_type', '=', 'media')
      .where('entity_id', '=', id)
      .orderBy('at')
      .execute(),
  );

describe('pictures, review fixes', () => {
  it('records the student’s own consent with their upload, so the photo stands at 18', async () => {
    const { person, cookie } = await studentIn(batchId);
    await ageOf(person.id, 16);
    await call('POST', `/api/people/${person.id}/parent-letter`, boss, {
      letterOn: new Date().toISOString().slice(0, 10),
      verified: true,
      purposes: [{ purpose: 'profile_photo', given: true }],
    });
    const set = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    expect(set.statusCode).toBe(200);
    const own = await runWithTenant(a.id, () =>
      db
        .selectFrom('consent_entries')
        .select(['given_by', 'action'])
        .where('user_id', '=', person.id)
        .where('purpose_key', '=', 'profile_photo')
        .orderBy('created_at')
        .execute(),
    );
    expect(own).toEqual([
      { given_by: 'parent', action: 'given' },
      { given_by: 'self', action: 'given' },
    ]);
    await ageOf(person.id, 19);
    expect((await call('GET', `/api/people/${person.id}/photo`, boss)).statusCode).toBe(200);
  });

  it('hides a photo whose consent lapsed at once, lets it be removed, and the night clears the rest', async () => {
    // A date of birth corrected to under 18, with no letter: the consent no longer holds.
    const first = await studentIn(batchId);
    await consent(first.cookie, true);
    await call('PUT', '/api/me/picture/photo', first.cookie, { jpeg: await jpeg() });
    await ageOf(first.person.id, 16);
    expect((await call('GET', `/api/people/${first.person.id}/photo`, boss)).statusCode).toBe(404);
    const view = (await call('GET', '/api/me/picture', first.cookie)).json<Picture>();
    expect(view).toMatchObject({ hasPhoto: true, consent: { on: false, locked: true } });
    const removed = await call('POST', '/api/me/picture/photo/remove', first.cookie);
    expect(removed.json<Picture>().hasPhoto).toBe(false);

    const second = await studentIn(batchId);
    await consent(second.cookie, true);
    const set = await call('PUT', '/api/me/picture/photo', second.cookie, { jpeg: await jpeg() });
    const id = set.json<Picture>().shown.photoId ?? '';
    const key = (await photoRow(id))?.object_key ?? '';
    await ageOf(second.person.id, 16);
    await runWithTenant(a.id, () => runRetention({ db, storage: app.storage }, new Date()));
    expect(await photoRow(id)).toBeUndefined();
    expect(await app.storage.get(key)).toBeNull();
    expect(await statusTrail(id)).toEqual([
      { from_status: 'pending', to_status: 'ready' },
      { from_status: 'ready', to_status: 'deleted' },
    ]);
  });

  it('keeps a photo given at 18 on the college’s day, not a day behind it at night (audit A99)', async () => {
    const { person, cookie } = await studentIn(batchId);
    await consent(cookie, true);
    const set = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    const id = set.json<Picture>().shown.photoId ?? '';
    // 18 today in India: the night runs at 03:00 there, still yesterday in UTC. Today's night, so
    // no session ends with a moved clock.
    const day = todayIn('Asia/Kolkata');
    await runWithTenant(a.id, () =>
      db
        .updateTable('users')
        .set({ date_of_birth: sql<string>`(${day}::date - interval '18 years')::date` })
        .where('id', '=', person.id)
        .execute(),
    );
    const night = new Date(`${day}T03:00:00+05:30`);
    await runWithTenant(a.id, () => runRetention({ db, storage: app.storage }, night));
    expect(await photoRow(id)).toMatchObject({ status: 'ready' });
    // At 18 the date of birth goes the same night (PRIVACY.md 5.6).
    const born = await runWithTenant(a.id, () =>
      db
        .selectFrom('users')
        .select('date_of_birth')
        .where('id', '=', person.id)
        .executeTakeFirstOrThrow(),
    );
    expect(born.date_of_birth).toBeNull();
  });

  it('leaves a file the store could not remove for the night, never without its row', async () => {
    const { cookie } = await studentIn(batchId);
    await consent(cookie, true);
    const first = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    const oldId = first.json<Picture>().shown.photoId ?? '';
    const oldKey = (await photoRow(oldId))?.object_key ?? '';
    const remove = app.storage.remove.bind(app.storage);
    app.storage.remove = () => Promise.reject(new Error('S3 had a moment'));
    try {
      const second = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
      expect(second.statusCode).toBe(200);
    } finally {
      app.storage.remove = remove;
    }
    expect(await photoRow(oldId)).toMatchObject({ status: 'deleted' });
    expect(await app.storage.get(oldKey)).not.toBeNull();
    await runWithTenant(a.id, () => runRetention({ db, storage: app.storage }, new Date()));
    expect(await photoRow(oldId)).toBeUndefined();
    expect(await app.storage.get(oldKey)).toBeNull();
  });

  it('sends a photo that browsers never keep, and records each withdrawal in the status history', async () => {
    const { person, cookie } = await studentIn(batchId);
    await consent(cookie, true);
    const set = await call('PUT', '/api/me/picture/photo', cookie, { jpeg: await jpeg() });
    const id = set.json<Picture>().shown.photoId ?? '';
    const sent = await call('GET', `/api/people/${person.id}/photo`, boss);
    expect(sent.headers['cache-control']).toBe('private, no-store');
    expect(sent.headers.etag).toBeUndefined();
    await consent(cookie, false);
    expect((await statusTrail(id)).at(-1)).toEqual({ from_status: 'ready', to_status: 'deleted' });
  });
});

describe('consent switches (audit A88)', () => {
  it('keeps one entry per change: the same switch again adds nothing', async () => {
    const { person, cookie } = await studentIn(null);
    const count = async () =>
      Number(
        (
          await runWithTenant(a.id, () =>
            db
              .selectFrom('consent_entries')
              .select((eb) => eb.fn.countAll<string>().as('n'))
              .where('user_id', '=', person.id)
              .where('purpose_key', '=', 'social_sharing')
              .executeTakeFirstOrThrow(),
          )
        ).n,
      );
    const flip = (on: boolean) =>
      call('POST', '/api/me/privacy/consents', cookie, { purpose: 'social_sharing', on });
    for (const on of [true, true, true, false, false, true])
      expect((await flip(on)).statusCode).toBe(200);
    expect(await count()).toBe(3);
    const state = (await call('GET', '/api/me/privacy', cookie)).json<{
      purposes: { key: string; on: boolean }[];
    }>();
    expect(state.purposes.find((p) => p.key === 'social_sharing')?.on).toBe(true);
  });
});

describe('the profile photo lookup (audit A98)', () => {
  it('finds a person’s photo through the media index by entity, never by scanning every file', async () => {
    const { person } = await studentIn(null);
    const plan = await runWithTenant(a.id, () =>
      db.transaction().execute(async (trx) => {
        // The table is small here: the planner is told to avoid a scan, so the plan shows what
        // index it can use.
        await sql`set local enable_seqscan = off`.execute(trx);
        const rows = await readyProfilePhotos(trx, [person.id]).explain();
        return rows.map((r) => String(Object.values(r)[0])).join('\n');
      }),
    );
    expect(plan).toMatch(/Index Cond: .*entity_id/);
  });
});
