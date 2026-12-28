// The answer to an access request (PRIVACY.md section 6): the principal has the worker make a
// bundle of the person's data, after a fresh check; the person (or the principal) downloads it for
// 7 days, each download audited; it holds their own data and files, no one else's and no sign-in
// secrets; it expires, and goes when the person is erased.
import { createHash, randomBytes } from 'node:crypto';
import { QUEUES, runWithTenant, type BundleJob } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
import { keyFor } from '@praxis/storage';
import { strFromU8, unzipSync } from 'fflate';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildBundle, collect, expireBundles } from '../../worker/src/bundle.ts';
import { erasePerson } from '../../worker/src/erasure.ts';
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
let dish = '';
let batchId = '';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(4).toString('hex');
const DAY = 86_400_000;

/** A student with a name of their own, a reviewed record with a photo, and a consent. */
async function studentWithWork() {
  const person = await newPerson(a, 'student');
  const marks = { name: `Bundled ${tag()}`, urn: `URN${tag()}` };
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
    feedback: `Good work, ${marks.name}.`,
  });
  await call('POST', '/api/me/privacy/consents', cookie, { purpose: 'social_sharing', on: true });
  return { person: { ...person, ...marks }, cookie, recordId, mediaId: asked.mediaId };
}

/** A function made in the database, in the college's context: its id. */
const functionOf = async (inCharge: string, by: string, nature: string) =>
  (
    await db
      .insertInto('functions')
      .values({
        number_year: 2026,
        number_seq: Number.parseInt(randomBytes(3).toString('hex'), 16) + 1,
        nature,
        party_name: 'Synthetic Party',
        in_charge_id: inCharge,
        created_by: by,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
  ).id;

/** The person asks to see their data; returns the request id. */
const askForData = async (cookie: string) =>
  (
    await call('POST', '/api/rights', cookie, {
      type: 'access',
      details: 'Please send me a copy of my data.',
    })
  ).json<{ id: string }>().id;
const make = (id: string) =>
  runWithTenant(a.id, () => buildBundle({ db, storage: app.storage }, a.id, id));
const bundleState = async (id: string) =>
  await platformDb
    .selectFrom('rights_requests')
    .select(['bundle_status', 'bundle_media_id'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, prof] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
  ]);
  [boss, teacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
  ]);
  const grams = (await call('GET', '/api/catalogue/units', boss))
    .json<{ id: string; code: string }[]>()
    .find((u) => u.code === 'g')?.id;
  const ingredient = (
    await call('POST', '/api/catalogue/ingredients', boss, {
      name: `Rava ${tag()}`,
      defaultUnitId: grams,
    })
  ).json<{ id: string }>().id;
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `B-${tag()}`,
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
      name: 'Batch B',
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: prof.id });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('the access bundle', () => {
  it("holds the person's own data and files, no one else's and no sign-in secrets; the person and the principal download it, audited", async () => {
    const [mine, theirs] = await Promise.all([studentWithWork(), studentWithWork()]);
    const id = await askForData(mine.cookie);
    expect((await call('POST', `/api/rights/${id}/bundle`, boss)).statusCode).toBe(200);
    const jobs = await app.queue.findJobs<BundleJob>(QUEUES.bundle, { data: { requestId: id } });
    expect(jobs).toHaveLength(1);
    expect((await bundleState(id)).bundle_status).toBe('pending');
    expect(await make(id)).toBe('ready');

    const download = await call('GET', `/api/rights/${id}/bundle`, mine.cookie);
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toBe('application/zip');
    expect(download.headers['cache-control']).toBe('private, no-store');
    const files = unzipSync(new Uint8Array(download.rawPayload));
    expect(Object.keys(files).toSorted()).toEqual(['data.json', `photos/${mine.mediaId}.jpg`]);
    expect(files[`photos/${mine.mediaId}.jpg`]?.length).toBeGreaterThan(1000);
    const json = strFromU8(files['data.json'] ?? new Uint8Array());
    const data = z
      .object({
        person: z.object({ name: z.string(), urn: z.string() }),
        records: z.array(
          z.object({
            ingredients: z.array(z.unknown()),
            assessment: z.object({ feedback: z.string() }),
          }),
        ),
        consent: z.array(z.object({ purpose_key: z.string(), action: z.string() })),
        signIns: z.array(z.record(z.string(), z.unknown())),
      })
      .parse(JSON.parse(json));
    expect(data.person).toMatchObject({ name: mine.person.name, urn: mine.person.urn });
    expect(data.records).toHaveLength(1);
    expect(data.records[0]?.ingredients).toHaveLength(1);
    // The prices a student found are theirs too: every costing field travels (Phase 15b).
    expect(Object.keys(Object(data.records[0]?.ingredients[0]))).toEqual(
      expect.arrayContaining([
        'rate_price_paise',
        'rate_quantity',
        'rate_unit',
        'rate_source',
        'is_unpriced',
        'amount_paise',
      ]),
    );
    expect(data.records[0]?.assessment.feedback).toBe(`Good work, ${mine.person.name}.`);
    expect(data.consent).toContainEqual(
      expect.objectContaining({ purpose_key: 'social_sharing', action: 'given' }),
    );
    // Where they signed in, without the token; nobody else's name, URN or address.
    expect(data.signIns.length).toBeGreaterThan(0);
    expect(Object.keys(data.signIns[0] ?? {})).not.toContain('token');
    for (const other of [theirs.person.name, theirs.person.urn, theirs.person.email])
      expect(json).not.toContain(other);
    // No sign-in secret: not their password, not their session's token, no such field at all.
    const token = /=([^.;]+)/.exec(mine.cookie)?.[1] ?? 'no-token';
    expect(json).not.toContain(mine.person.password);
    expect(json).not.toContain(token);
    expect(json).not.toMatch(/"(password|token|token_hash|secret|backup_codes|public_key)":/i);

    // Told in their inbox; the principal can download it too; no one else can.
    const told = await runWithTenant(a.id, () =>
      db
        .selectFrom('notifications')
        .select('title')
        .where('user_id', '=', mine.person.id)
        .where('type', '=', 'export_ready')
        .execute(),
    );
    expect(told).toEqual([{ title: 'Your data is ready to download' }]);
    expect((await call('GET', `/api/rights/${id}/bundle`, boss)).statusCode).toBe(200);
    expect((await call('GET', `/api/rights/${id}/bundle`, theirs.cookie)).statusCode).toBe(404);
    expect((await call('GET', `/api/rights/${id}/bundle`, teacher)).statusCode).toBe(404);
    const audited = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('action')
        .where('entity_id', '=', id)
        .where('action', 'like', 'rights.bundle%')
        .orderBy('seq')
        .execute(),
    );
    expect(audited.map((e) => e.action)).toEqual([
      'rights.bundle_requested',
      'rights.bundle_downloaded',
      'rights.bundle_downloaded',
    ]);
    // The list says it is ready, and until when.
    const listed = (await call('GET', '/api/rights?mine=true', mine.cookie))
      .json<{ items: { id: string; bundle: { status: string; expiresAt: string } | null }[] }>()
      .items.find((r) => r.id === id);
    expect(listed?.bundle).toEqual({ status: 'ready', expiresAt: expect.any(String) });
  });

  it('is made for an access request only, one at a time', async () => {
    const { cookie } = await studentWithWork();
    const id = await askForData(cookie);
    const grievance = (
      await call('POST', '/api/rights', cookie, {
        type: 'grievance',
        details: 'The lab was cancelled without notice.',
      })
    ).json<{ id: string }>().id;
    expect((await call('POST', `/api/rights/${grievance}/bundle`, boss)).json().error).toBe(
      'not_access',
    );
    const first = await call('POST', `/api/rights/${id}/bundle`, boss);
    expect(first.statusCode).toBe(200);
    expect((await call('POST', `/api/rights/${id}/bundle`, boss)).json().error).toBe(
      'bundle_exists',
    );
  });

  it('asks a principal whose check is old to check again', async () => {
    const { cookie } = await studentWithWork();
    const id = await askForData(cookie);
    const head = await newPerson(a, 'principal');
    const session = await strongSession(app, a, head);
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', head.id)
      .execute();
    const refused = await call('POST', `/api/rights/${id}/bundle`, session);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toBe('recent_check_required');
  });

  it('expires after 7 days: the file goes and the request lets go of it', async () => {
    const { cookie } = await studentWithWork();
    const id = await askForData(cookie);
    await call('POST', `/api/rights/${id}/bundle`, boss);
    await make(id);
    const { bundle_media_id: mediaId } = await bundleState(id);
    const key = (
      await platformDb
        .selectFrom('media')
        .select('object_key')
        .where('id', '=', mediaId ?? '')
        .executeTakeFirstOrThrow()
    ).object_key;
    expect(await app.storage.get(key)).not.toBeNull();
    const night = (days: number) =>
      runWithTenant(a.id, () =>
        expireBundles({ db, storage: app.storage }, new Date(Date.now() + days * DAY)),
      );
    // Not yet on day 6.
    await night(6);
    expect((await bundleState(id)).bundle_status).toBe('ready');
    await night(8);
    expect(await app.storage.get(key)).toBeNull();
    expect(await bundleState(id)).toEqual({ bundle_status: 'expired', bundle_media_id: null });
    expect(
      await platformDb
        .selectFrom('media')
        .select('id')
        .where('id', '=', mediaId ?? '')
        .execute(),
    ).toEqual([]);
    expect((await call('GET', `/api/rights/${id}/bundle`, cookie)).statusCode).toBe(404);
    // A new one can be asked for now.
    expect((await call('POST', `/api/rights/${id}/bundle`, boss)).statusCode).toBe(200);
  });

  it('goes with the person when they are erased', async () => {
    const { person, cookie } = await studentWithWork();
    const id = await askForData(cookie);
    await call('POST', `/api/rights/${id}/bundle`, boss);
    await make(id);
    const { bundle_media_id: mediaId } = await bundleState(id);
    await runWithTenant(a.id, async () => {
      await db
        .updateTable('users')
        .set({ status: 'deletion_pending', deletion_scheduled_for: new Date() })
        .where('id', '=', person.id)
        .execute();
      expect(await erasePerson({ db, storage: app.storage }, person.id, new Date())).toBe('erased');
    });
    expect(await bundleState(id)).toEqual({ bundle_status: 'expired', bundle_media_id: null });
    expect(
      await platformDb
        .selectFrom('media')
        .select('id')
        .where('id', '=', mediaId ?? '')
        .execute(),
    ).toEqual([]);
  });

  it("keeps the college's marking settings, and holds the rest of what is stored about the person (review, 6 Dec 2026)", async () => {
    const mine = await studentWithWork();
    const recordId = (
      await runWithTenant(a.id, () =>
        db
          .selectFrom('work_records')
          .select('id')
          .where('student_id', '=', mine.person.id)
          .executeTakeFirstOrThrow(),
      )
    ).id;
    await runWithTenant(a.id, async () => {
      await db
        .insertInto('record_revisions')
        .values({
          record_id: recordId,
          section: 'method',
          content: 'My earlier method',
          reason: 'conflict',
        })
        .execute();
      await db
        .insertInto('user_devices')
        .values({
          user_id: mine.person.id,
          public_key: JSON.stringify({ kty: 'EC' }),
          key_thumbprint: 'T'.repeat(43),
        })
        .execute();
    });
    const marking = (value: boolean) =>
      runWithTenant(a.id, () =>
        db
          .insertInto('tenant_settings')
          .values({ key: 'marking.show_marks', value: JSON.stringify(value) })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'key']).doUpdateSet({ value: JSON.stringify(value) }),
          )
          .execute(),
      );
    await marking(false);
    // A profile, with a field the college then hides: the bundle holds what is kept.
    const profiled = await call('PUT', '/api/me/profile', mine.cookie, {
      gender: null,
      phone: '9876543210',
      guardianName: 'Sunita Synthetic',
      guardianRelation: 'mother',
      guardianPhone: '9876500000',
      bloodGroup: 'B+',
    });
    expect(profiled.statusCode).toBe(200);
    await call('POST', '/api/me/privacy/consents', mine.cookie, {
      purpose: 'profile_photo',
      on: true,
    });
    const pictured = await call('PUT', '/api/me/picture/photo', mine.cookie, {
      jpeg: (
        await sharp({ create: { width: 400, height: 400, channels: 3, background: '#468' } })
          .jpeg()
          .toBuffer()
      ).toString('base64'),
    });
    const photoId = pictured.json<{ shown: { photoId: string } }>().shown.photoId;
    const bloodGroup = (mode: string) =>
      call('PUT', '/api/settings/profiles', boss, {
        gender: 'optional',
        phone: 'optional',
        guardian: 'optional',
        bloodGroup: mode,
      });
    await bloodGroup('hidden');
    try {
      const id = await askForData(mine.cookie);
      await call('POST', `/api/rights/${id}/bundle`, boss);
      await make(id);
      const zip = await call('GET', `/api/rights/${id}/bundle`, mine.cookie);
      // The profile photo is one of their files.
      expect(Object.keys(unzipSync(new Uint8Array(zip.rawPayload)))).toContain(
        `profile-photo/${photoId}.jpg`,
      );
      const data = z
        .object({
          records: z.array(z.object({ assessment: z.record(z.string(), z.unknown()) })),
          revisions: z.array(z.object({ content: z.string() })),
          devices: z.array(z.object({ key_thumbprint: z.string() })),
          passkeys: z.array(z.unknown()),
          profile: z.object({
            phone: z.string(),
            guardian_name: z.string(),
            blood_group: z.string(),
          }),
          about: z.string(),
        })
        .parse(
          JSON.parse(
            strFromU8(unzipSync(new Uint8Array(zip.rawPayload))['data.json'] ?? new Uint8Array()),
          ),
        );
      // The college hides marks from students: the bundle does too (J7.3).
      expect(Object.keys(data.records[0]?.assessment ?? {})).not.toContain('marks_awarded');
      expect(data.records[0]?.assessment).toMatchObject({ rating: 4 });
      expect(data.revisions.map((r) => r.content)).toEqual(['My earlier method']);
      expect(data.devices.map((d) => d.key_thumbprint)).toEqual(['T'.repeat(43)]);
      expect(data.about).toMatch(/Left out/);
      expect(data.profile).toMatchObject({
        phone: '9876543210',
        guardian_name: 'Sunita Synthetic',
        blood_group: 'B+',
      });
    } finally {
      await bloodGroup('optional');
      await marking(true);
    }
  });

  it('holds a staff member’s stores, the banquet orders they ran or planned, and the notes they wrote (audit A100)', async () => {
    const chef = await newPerson(a, 'professor');
    const other = await newPerson(a, 'professor');
    const data = await runWithTenant(a.id, async () => {
      const store = await db
        .insertInto('stores')
        .values({ name: `Main store ${tag()}` })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('store_managers')
        .values({ store_id: store.id, user_id: chef.id, added_by: other.id })
        .execute();
      const ran = await functionOf(chef.id, other.id, 'Wedding lunch');
      await functionOf(other.id, chef.id, 'Board dinner');
      await functionOf(other.id, other.id, 'Not theirs');
      await db
        .insertInto('function_updates')
        .values({
          function_id: ran,
          kind: 'note',
          body: 'Twelve tables, two buffets.',
          author_id: chef.id,
        })
        .execute();
      return (await collect(db, chef.id, new Date())).data;
    });
    expect(data.stores.map((x) => x.name)).toEqual([expect.stringMatching(/^Main store /)]);
    expect(data.functionsRun.map((f) => [f.nature, f.in_charge, f.planned])).toEqual([
      ['Wedding lunch', true, false],
      ['Board dinner', false, true],
    ]);
    expect(data.functionNotes.map((n) => [n.nature, n.body])).toEqual([
      ['Wedding lunch', 'Twelve tables, two buffets.'],
    ]);
    // Nothing of the customer who booked.
    expect(JSON.stringify([data.functionsRun, data.functionNotes])).not.toContain('Synthetic');
  });

  it('lets a request stuck being made be asked again, and the night marks it failed (review, 6 Dec 2026)', async () => {
    const { person, cookie } = await studentWithWork();
    const id = await askForData(cookie);
    // As if its job was lost an hour ago: still "pending".
    await platformDb
      .updateTable('rights_requests')
      .set({ bundle_status: 'pending' })
      .where('id', '=', id)
      .execute();
    const stuck = (
      await platformDb
        .insertInto('rights_requests')
        .values({
          tenant_id: a.id,
          user_id: person.id,
          raised_by: person.id,
          type: 'access',
          details: 'Please send me a copy of my data.',
          due_at: new Date(Date.now() + 80 * DAY),
          bundle_status: 'pending',
          created_at: new Date(Date.now() - 60 * 60_000),
          updated_at: new Date(Date.now() - 60 * 60_000),
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    // Just asked: still being made.
    expect((await call('POST', `/api/rights/${id}/bundle`, boss)).json().error).toBe(
      'bundle_exists',
    );
    // An hour without an answer: it can be asked again.
    expect((await call('POST', `/api/rights/${stuck}/bundle`, boss)).statusCode).toBe(200);
    // The night marks a lost one failed, so no screen waits for ever.
    await runWithTenant(a.id, () =>
      expireBundles({ db, storage: app.storage }, new Date(Date.now() + 31 * 60_000)),
    );
    expect((await bundleState(id)).bundle_status).toBe('failed');
    // Even once the request is answered: the person is still owed it.
    const maker = await strongSession(app, a, await newPerson(a, 'principal'));
    await platformDb
      .updateTable('rights_requests')
      .set({ status: 'resolved', resolution: 'Sent.', resolved_at: new Date() })
      .where('id', '=', id)
      .execute();
    expect((await call('POST', `/api/rights/${id}/bundle`, maker)).statusCode).toBe(200);
  });

  it("asks the principal for a fresh check to download someone else's bundle (review, 6 Dec 2026)", async () => {
    const { cookie } = await studentWithWork();
    const id = await askForData(cookie);
    // Made by another principal: one session asks for at most 10 bundles an hour.
    const maker = await strongSession(app, a, await newPerson(a, 'principal'));
    expect((await call('POST', `/api/rights/${id}/bundle`, maker)).statusCode).toBe(200);
    await make(id);
    const head = await newPerson(a, 'principal');
    const session = await strongSession(app, a, head);
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', head.id)
      .execute();
    const refused = await call('GET', `/api/rights/${id}/bundle`, session);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toBe('recent_check_required');
    // The person's own needs none.
    expect((await call('GET', `/api/rights/${id}/bundle`, cookie)).statusCode).toBe(200);
  });
  it('is made again without a photo taken down while it was being made (review of A35)', async () => {
    const mine = await studentWithWork();
    const id = await askForData(mine.cookie);
    const principal = await strongSession(app, a, await newPerson(a, 'principal'));
    expect((await call('POST', `/api/rights/${id}/bundle`, principal)).statusCode).toBe(200);
    // A journal that printed the photo is among their files.
    await runWithTenant(a.id, async () => {
      const fileId = uuidv7();
      const key = keyFor('pdf_export', a.id, fileId, 'journal');
      await app.storage.put(key, Buffer.from('%PDF'));
      const { student_id: owner } = await db
        .selectFrom('work_records')
        .select('student_id')
        .where('id', '=', mine.recordId)
        .executeTakeFirstOrThrow();
      const expires = new Date(Date.now() + 30 * DAY);
      await db
        .insertInto('media')
        .values({
          id: fileId,
          kind: 'pdf_export',
          owner_user_id: owner,
          object_key: key,
          content_type: 'application/pdf',
          byte_size: 4,
          status: 'ready',
          delete_after: expires,
        })
        .execute();
      const made = await db
        .insertInto('pdf_exports')
        .values({
          user_id: owner,
          template_key: 'mise',
          status: 'ready',
          media_id: fileId,
          expires_at: expires,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('pdf_export_items')
        .values({ export_id: made.id, record_id: mine.recordId, position: 0 })
        .execute();
    });
    const get = app.storage.get.bind(app.storage);
    let takenDown = 0;
    const spy = vi.spyOn(app.storage, 'get').mockImplementation(async (key) => {
      const bytes = await get(key);
      if (takenDown === 0 && key.includes('/photos/')) {
        const answer = await call('POST', `/api/media/${mine.mediaId}/take-down`, principal, {
          reason: 'A face in the picture.',
        });
        takenDown = answer.statusCode;
      }
      return bytes;
    });
    try {
      expect(await make(id)).toBe('ready');
    } finally {
      spy.mockRestore();
    }
    expect(takenDown).toBe(200);
    const download = await call('GET', `/api/rights/${id}/bundle`, mine.cookie);
    expect(download.statusCode).toBe(200);
    expect(Object.keys(unzipSync(new Uint8Array(download.rawPayload)))).toEqual(['data.json']);
  });
  it('is written and downloaded as a stream, never held whole in memory (audit A32)', async () => {
    const mine = await studentWithWork();
    const id = await askForData(mine.cookie);
    // A principal of their own: the tests above spent the route's limit for the first.
    const principal = await strongSession(app, a, await newPerson(a, 'principal'));
    expect((await call('POST', `/api/rights/${id}/bundle`, principal)).statusCode).toBe(200);
    const whole: string[] = [];
    const put = app.storage.put.bind(app.storage);
    const get = app.storage.get.bind(app.storage);
    const puts = vi.spyOn(app.storage, 'put').mockImplementation(async (key, bytes) => {
      if (key.includes('/data-exports/')) whole.push(`put ${key}`);
      await put(key, bytes);
    });
    const gets = vi.spyOn(app.storage, 'get').mockImplementation(async (key) => {
      if (key.includes('/data-exports/')) whole.push(`get ${key}`);
      return get(key);
    });
    try {
      expect(await make(id)).toBe('ready');
      const download = await call('GET', `/api/rights/${id}/bundle`, mine.cookie);
      expect(download.statusCode).toBe(200);
      expect(Number(download.headers['content-length'])).toBe(download.rawPayload.length);
      const files = unzipSync(new Uint8Array(download.rawPayload));
      expect(Object.keys(files).toSorted()).toEqual(['data.json', `photos/${mine.mediaId}.jpg`]);
      // The kept size and hash are the file's.
      const media = await platformDb
        .selectFrom('rights_requests as r')
        .innerJoin('media as m', 'm.id', 'r.bundle_media_id')
        .select(['m.byte_size', 'm.sha256'])
        .where('r.id', '=', id)
        .executeTakeFirstOrThrow();
      expect(Number(media.byte_size)).toBe(download.rawPayload.length);
      expect(Buffer.from(media.sha256 ?? []).toString('hex')).toBe(
        createHash('sha256').update(download.rawPayload).digest('hex'),
      );
    } finally {
      puts.mockRestore();
      gets.mockRestore();
    }
    expect(whole).toEqual([]);
  });
});
