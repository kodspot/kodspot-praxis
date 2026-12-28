// Sharing a dish (J9): the composer's facts and the locks (consent, a parent's letter for a minor,
// reviewed work only by default), the card at each platform's size in each design, and the share
// log, which never holds the caption.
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
  type Person,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let boss: string;
let teacher: string;
let pupil: string;
let classmate: string;
let student: Person;
let dish = '';
let batchId = '';
let reviewed = '';
let submitted = '';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');

interface Share {
  block: string | null;
  nameAllowed: boolean;
  message: string | null;
  photos: { id: string }[];
  collegeShown: boolean;
  hashtags: string[];
  available: boolean;
}
const share = async (id: string, cookie = pupil) =>
  (await call('GET', `/api/records/${id}/share`, cookie)).json<Share>();
const consent = (cookie: string, on: boolean) =>
  call('POST', '/api/me/privacy/consents', cookie, { purpose: 'social_sharing', on });
/** The principal's parent-letter rule for students under 18 (ADR-0029). */
const letterRule = (on: boolean) => call('PUT', '/api/settings/minors', boss, { parentLetter: on });
/** The principal's own switch on the settings screen. */
const setReviewedOnly = async (on: boolean) => {
  const saved = await call('PUT', '/api/settings/sharing', boss, { reviewedOnly: on });
  expect(saved.json()).toEqual({ reviewedOnly: on });
};

/** A submitted record of the student's, with one real photo. */
async function written(cookie: string): Promise<string> {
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
  const id = (await call('POST', '/api/records', cookie, { sessionId, dishId: dish })).json<{
    id: string;
  }>().id;
  const bytes = await sharp({
    create: { width: 1600, height: 1200, channels: 3, background: '#c84' },
  })
    .jpeg({ quality: 82 })
    .toBuffer();
  const asked = await call('POST', `/api/records/${id}/photos`, cookie, {
    byteSize: bytes.length,
    clientId: uuidv7(),
    credit: '',
  });
  const { mediaId, upload } = asked.json<{ mediaId: string; upload: { url: string } }>();
  await app.inject(a.host, {
    method: 'PUT',
    url: upload.url,
    payload: bytes,
    headers: { 'content-type': 'image/jpeg' },
  });
  await call('POST', `/api/media/${mediaId}/uploaded`, cookie);
  await call('PATCH', `/api/records/${id}`, cookie, { method: 'Steam, then temper.' });
  const done = await call('POST', `/api/records/${id}/submit`, cookie);
  if (done.statusCode !== 200) throw new Error(`submit failed: ${done.body}`);
  return id;
}

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, prof, mine, peer] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
  ]);
  student = mine;
  // Both have answered the age question, as every student does before the app opens.
  await runWithTenant(a.id, () =>
    db
      .updateTable('users')
      .set({ age_confirmed_at: new Date() })
      .where('id', 'in', [mine.id, peer.id])
      .execute(),
  );
  [boss, teacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
  ]);
  // These tests prove the parent-letter rule (J1.8), which is a college setting since Phase 17c.
  const letter = await app.inject(a.host, {
    method: 'PUT',
    url: '/api/settings/minors',
    cookie: boss,
    payload: { parentLetter: true },
  });
  if (letter.statusCode !== 200) throw new Error(`Setting failed: ${letter.body}`);
  [pupil, classmate] = await Promise.all([
    signIn(app, a, mine).then((s) => s.cookie),
    signIn(app, a, peer).then((s) => s.cookie),
  ]);
  const grams = (await call('GET', '/api/catalogue/units', boss))
    .json<{ id: string; code: string }[]>()
    .find((u) => u.code === 'g')?.id;
  const rice = (
    await call('POST', '/api/catalogue/ingredients', boss, {
      name: `Dosa rice ${tag()}`,
      defaultUnitId: grams,
    })
  ).json<{ id: string }>().id;
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `S-${tag()}`,
      name: `Masala dosa ${tag()}`,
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
  batchId = (
    await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: 'Batch S',
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: prof.id });
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values([
        { batch_id: batchId, user_id: mine.id, member_kind: 'student' },
        { batch_id: batchId, user_id: peer.id, member_kind: 'student' },
      ])
      .execute(),
  );
  reviewed = await written(pupil);
  submitted = await written(pupil);
  const signed = await call('POST', `/api/records/${reviewed}/review/sign-off`, teacher, {
    rating: 4,
    marksAwarded: 8,
    feedback: 'Crisp and even.',
  });
  if (signed.statusCode !== 200) throw new Error(`sign-off failed: ${signed.body}`);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J9: sharing a dish', () => {
  it('is locked until the student turns sharing on, and says so (J9.3)', async () => {
    await consent(pupil, false);
    expect(await share(reviewed)).toMatchObject({
      block: 'consent',
      message: expect.stringMatching(/privacy choices/),
    });
    const card = await call('POST', `/api/records/${reviewed}/share/card`, pupil, {
      photoId: (await share(reviewed)).photos[0]?.id,
      template: 'mise',
      platform: 'instagram_feed',
      withName: false,
    });
    expect(card.statusCode).toBe(403);
    expect(card.json<{ error: string }>().error).toBe('share_consent');
    await consent(pupil, true);
    expect(await share(reviewed)).toMatchObject({ block: null, available: true });
  });

  it('needs a parent’s letter for a student under 18, as well as their own consent (J9.3)', async () => {
    const minor = await newPerson(a, 'student');
    await runWithTenant(a.id, () =>
      db
        .updateTable('users')
        // 17 years old: under 18 until next year.
        .set({ date_of_birth: `${new Date().getFullYear() - 17}-01-01` })
        .where('id', '=', minor.id)
        .execute(),
    );
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({ batch_id: batchId, user_id: minor.id, member_kind: 'student' })
        .execute(),
    );
    const cookie = (await signIn(app, a, minor)).cookie;
    const record = await written(cookie);
    await call('POST', `/api/records/${record}/review/sign-off`, teacher, {
      rating: 3,
      marksAwarded: 7,
      feedback: 'Good.',
    });
    // Their own switch cannot be turned on without the letter.
    expect((await consent(cookie, true)).statusCode).toBe(403);
    expect((await share(record, cookie)).block).toBe('parent_letter');
    const letter = await call('POST', `/api/people/${minor.id}/parent-letter`, boss, {
      letterOn: todayIn('Asia/Kolkata'),
      verified: true,
      purposes: [{ purpose: 'social_sharing', given: true }],
    });
    expect(letter.statusCode).toBe(200);
    expect((await share(record, cookie)).block).toBeNull();
    // The letter agrees to the dish and the college on the picture, not the student's name.
    expect(await share(record, cookie)).toMatchObject({ nameAllowed: false });
    const photoId = (await share(record, cookie)).photos[0]?.id;
    const named = await call('POST', `/api/records/${record}/share/card`, cookie, {
      photoId,
      template: 'mise',
      platform: 'instagram_feed',
      withName: true,
    });
    expect(named.statusCode).toBe(403);
    expect(named.json<{ error: string }>().error).toBe('share_name_minor');
    const unnamed = await call('POST', `/api/records/${record}/share/card`, cookie, {
      photoId,
      template: 'mise',
      platform: 'instagram_feed',
      withName: false,
    });
    expect(unnamed.statusCode).toBe(200);
    expect(
      (
        await call('POST', `/api/records/${record}/share/log`, cookie, {
          platform: 'x',
          template: 'mise',
          method: 'native',
          withName: true,
        })
      ).statusCode,
    ).toBe(403);
    // An adult may choose.
    expect((await share(reviewed)).nameAllowed).toBe(true);
  });

  it('never names a student under 18 on a card, with or without the parent-letter rule (audit A78)', async () => {
    expect((await letterRule(false)).statusCode).toBe(200);
    try {
      const minor = await newPerson(a, 'student');
      await runWithTenant(a.id, async () => {
        await db
          .updateTable('users')
          // 17 years old: under 18 until next year.
          .set({ date_of_birth: `${new Date().getFullYear() - 17}-01-01` })
          .where('id', '=', minor.id)
          .execute();
        await db
          .insertInto('batch_members')
          .values({ batch_id: batchId, user_id: minor.id, member_kind: 'student' })
          .execute();
      });
      const cookie = (await signIn(app, a, minor)).cookie;
      const record = await written(cookie);
      await call('POST', `/api/records/${record}/review/sign-off`, teacher, {
        rating: 3,
        marksAwarded: 7,
        feedback: 'Good.',
      });
      // Their own consent is enough to share, without a letter: the dish, never their name.
      expect((await consent(cookie, true)).statusCode).toBe(200);
      const facts = await share(record, cookie);
      expect(facts).toMatchObject({ block: null, nameAllowed: false });
      const card = (withName: boolean) =>
        call('POST', `/api/records/${record}/share/card`, cookie, {
          photoId: facts.photos[0]?.id,
          template: 'mise',
          platform: 'instagram_feed',
          withName,
        });
      const named = await card(true);
      expect(named.statusCode).toBe(403);
      expect(named.json<{ error: string }>().error).toBe('share_name_minor');
      expect((await card(false)).statusCode).toBe(200);
      const logged = await call('POST', `/api/records/${record}/share/log`, cookie, {
        platform: 'x',
        template: 'mise',
        method: 'native',
        withName: true,
      });
      expect(logged.statusCode).toBe(403);
    } finally {
      expect((await letterRule(true)).statusCode).toBe(200);
    }
  });

  it('names no student who has not yet answered the age question', async () => {
    const unasked = await newPerson(a, 'student');
    await runWithTenant(a.id, async () => {
      await db
        .insertInto('batch_members')
        .values({ batch_id: batchId, user_id: unasked.id, member_kind: 'student' })
        .execute();
      await db
        .updateTable('users')
        .set({ age_confirmed_at: null })
        .where('id', '=', unasked.id)
        .execute();
    });
    const cookie = (await signIn(app, a, unasked)).cookie;
    expect((await share(await written(cookie), cookie)).nameAllowed).toBe(false);
  });

  it('says what kind of work an activity’s card shows, not food production (audit A78)', async () => {
    await consent(pupil, true);
    const photoId = (await share(reviewed)).photos[0]?.id;
    const card = async () => {
      const made = await call('POST', `/api/records/${reviewed}/share/card`, pupil, {
        photoId,
        template: 'glasshouse',
        platform: 'instagram_feed',
        withName: false,
      });
      expect(made.statusCode).toBe(200);
      return made.rawPayload;
    };
    const kindOf = (kind: 'food_production' | 'activity') =>
      runWithTenant(a.id, () =>
        db.updateTable('work_records').set({ kind }).where('id', '=', reviewed).execute(),
      );
    const asDish = await card();
    // The same card again is the same picture: only the label can make the next one differ.
    expect((await card()).equals(asDish)).toBe(true);
    await kindOf('activity');
    try {
      expect((await card()).equals(asDish)).toBe(false);
    } finally {
      await kindOf('food_production');
    }
  });

  it('shares only reviewed work by default; when allowed, unreviewed work never names the college (J9.4)', async () => {
    await consent(pupil, true);
    expect(await share(submitted)).toMatchObject({
      block: 'not_reviewed',
      message: expect.stringMatching(/reviewed/),
    });
    const ofReviewed = await share(reviewed);
    expect(ofReviewed.collegeShown).toBe(true);
    expect(ofReviewed.hashtags.length).toBe(5);
    await setReviewedOnly(false);
    try {
      const ofSubmitted = await share(submitted);
      expect(ofSubmitted).toMatchObject({ block: null, collegeShown: false });
      expect(ofSubmitted.hashtags).toHaveLength(4);
    } finally {
      await setReviewedOnly(true);
    }
    // Only the principal changes it, and each change is audited.
    expect(
      (await call('PUT', '/api/settings/sharing', teacher, { reviewedOnly: false })).statusCode,
    ).toBe(403);
    const audited = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('action', '=', 'settings.sharing_changed')
        .orderBy('seq')
        .execute(),
    );
    expect(audited.map((e) => e.after)).toEqual([{ reviewedOnly: false }, { reviewedOnly: true }]);
  });

  it('makes the card at each platform’s size, in every design (J9.1)', async () => {
    await consent(pupil, true);
    const photoId = (await share(reviewed)).photos[0]?.id;
    for (const [platform, height] of [
      ['instagram_feed', 1350],
      ['whatsapp_status', 1920],
    ] as const)
      for (const template of ['mise', 'pass', 'glasshouse']) {
        const card = await call('POST', `/api/records/${reviewed}/share/card`, pupil, {
          photoId,
          template,
          platform,
          withName: true,
        });
        expect(card.statusCode).toBe(200);
        expect(card.headers['content-type']).toBe('image/jpeg');
        expect(card.headers['cache-control']).toBe('private, no-store');
        const meta = await sharp(card.rawPayload).metadata();
        expect({ format: meta.format, width: meta.width, height: meta.height }).toEqual({
          format: 'jpeg',
          width: 1080,
          height,
        });
      }
  });

  it('is for the student’s own record and its own photos only', async () => {
    await consent(pupil, true);
    await consent(classmate, true);
    expect((await call('GET', `/api/records/${reviewed}/share`, classmate)).statusCode).toBe(404);
    expect((await call('GET', `/api/records/${reviewed}/share`, teacher)).statusCode).toBe(403);
    const card = await call('POST', `/api/records/${reviewed}/share/card`, pupil, {
      photoId: (await share(submitted)).photos[0]?.id,
      template: 'pass',
      platform: 'threads',
      withName: false,
    });
    expect(card.statusCode).toBe(400);
    const bad = await call('POST', `/api/records/${reviewed}/share/card`, pupil, {
      photoId: (await share(reviewed)).photos[0]?.id,
      template: 'mise',
      platform: 'myspace',
      withName: false,
    });
    expect(bad.statusCode).toBe(400);
  });

  it('logs each share with platform and design, never the caption (J9.5)', async () => {
    await consent(pupil, true);
    const logged = await call('POST', `/api/records/${reviewed}/share/log`, pupil, {
      platform: 'threads',
      template: 'glasshouse',
      method: 'download',
      withName: true,
      caption: 'This must not be kept',
    });
    expect(logged.statusCode).toBe(200);
    const rows = await runWithTenant(a.id, () =>
      db.selectFrom('share_events').selectAll().where('record_id', '=', reviewed).execute(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      user_id: student.id,
      platform: 'threads',
      template_key: 'glasshouse',
      method: 'download',
      with_name: true,
    });
    expect(JSON.stringify(rows)).not.toContain('This must not be kept');
    // Not while sharing is off.
    await consent(pupil, false);
    const refused = await call('POST', `/api/records/${reviewed}/share/log`, pupil, {
      platform: 'x',
      template: 'mise',
      method: 'native',
      withName: false,
    });
    expect(refused.statusCode).toBe(403);
    await consent(pupil, true);
  });
});
