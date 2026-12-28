// The printed journal (J8): a student exports their own records only, the worker renders the PDF
// with every paper-sheet field (SPEC section 4) and only what the college lets students see of
// reviews, the student downloads it, and an expired file is made again. Renders with the real
// Typst that `pnpm stack:up` installs.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { runWithTenant } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
// By path: the worker depends on the API for its own tests, so the API cannot depend on it.
import { runRetention } from '../../worker/src/erasure.ts';
import { markExportFailed, renderExport } from '../../worker/src/journal.ts';
import { extractText, getDocumentProxy } from 'unpdf';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
let pupil: string;
let pupilPerson: { email: string; password: string };
let classmate: string;
let dish = '';
let batchId = '';
let rice = '';
let riceId = '';
let grams = '';
const typst = join('.local', 'typst', process.platform === 'win32' ? 'typst.exe' : 'typst');

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');

/** A submitted record with every sheet field filled and one photo with a credit. */
async function written(cookie: string, method: string): Promise<string> {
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
  const units = (await call('GET', '/api/catalogue/units', cookie)).json<
    { id: string; code: string }[]
  >();
  await call('PATCH', `/api/records/${id}`, cookie, {
    method,
    notes: 'Rest the rice before plating.',
    cookingTimeMin: 35,
    temperatureC: 180,
    yieldPortions: 4,
    portionSize: 150,
    portionUnitId: units.find((u) => u.code === 'g')?.id,
  });
  const lines = (await call('GET', `/api/records/${id}`, cookie)).json<{
    lines: {
      id: string;
      ingredientId: string;
      ingredientName: string;
      quantity: number;
      unitId: string;
      version: number;
    }[];
  }>().lines;
  await call('PUT', `/api/records/${id}/lines`, cookie, {
    lines: lines.map((l) => ({ ...l, miseEnPlace: 'Washed twice', isManual: false, edited: true })),
    knownIds: lines.map((l) => l.id),
  });
  // A real, decodable photo, as the phone makes them.
  const bytes = await sharp({
    create: { width: 1600, height: 1200, channels: 3, background: '#c84' },
  })
    .jpeg({ quality: 82 })
    .toBuffer();
  const asked = await call('POST', `/api/records/${id}/photos`, cookie, {
    byteSize: bytes.length,
    clientId: uuidv7(),
    credit: 'Chef Asha',
  });
  const { mediaId, upload } = asked.json<{ mediaId: string; upload: { url: string } }>();
  await app.inject(a.host, {
    method: 'PUT',
    url: upload.url,
    payload: bytes,
    headers: { 'content-type': 'image/jpeg' },
  });
  await call('POST', `/api/media/${mediaId}/uploaded`, cookie);
  const done = await call('POST', `/api/records/${id}/submit`, cookie);
  if (done.statusCode !== 200) throw new Error(`submit failed: ${done.body}`);
  return id;
}

/** Exports, renders as the worker does, and returns the file's text. */
async function exported(recordIds: string[], template = 'mise', cookie = pupil) {
  const created = await call('POST', '/api/journal/exports', cookie, { template, recordIds });
  expect(created.statusCode).toBe(200);
  const exportId = created.json<{ id: string }>().id;
  const started = performance.now();
  await runWithTenant(a.id, () =>
    renderExport({ db, storage: app.storage, typst, tenantId: a.id }, exportId),
  );
  const seconds = (performance.now() - started) / 1000;
  const file = await call('GET', `/api/journal/exports/${exportId}/file`, cookie);
  expect(file.statusCode).toBe(200);
  expect(file.headers['content-type']).toBe('application/pdf');
  const pdf = await getDocumentProxy(new Uint8Array(file.rawPayload));
  const { text } = await extractText(pdf, { mergePages: true });
  return { exportId, text: text.replaceAll(/\s+/g, ' '), pages: pdf.numPages, seconds };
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

let first = '';
const urn = `URN${tag()}`;
let second = '';

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  const [principal, prof, mine, peer] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
  ]);

  await runWithTenant(a.id, () =>
    db.updateTable('users').set({ urn }).where('id', '=', mine.id).execute(),
  );
  [boss, teacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
  ]);
  [pupil, classmate] = await Promise.all([
    signIn(app, a, (pupilPerson = mine)).then((s) => s.cookie),
    signIn(app, a, peer).then((s) => s.cookie),
  ]);
  const units = (await call('GET', '/api/catalogue/units', boss)).json<
    { id: string; code: string }[]
  >();
  grams = units.find((u) => u.code === 'g')?.id ?? '';
  rice = `Basmati ${tag()}`;
  riceId = (
    await call('POST', '/api/catalogue/ingredients', boss, { name: rice, defaultUnitId: grams })
  ).json<{ id: string }>().id;
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `J-${tag()}`,
      name: `Jeera rice ${tag()}`,
      basePax: 4,
      lines: [{ ingredientId: riceId, quantity: 200, unitId: grams }],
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
      name: 'Batch J',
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
  // This file makes more journals in an hour than a student may.
  await setting('journal.per_hour', 100);
  first = await written(pupil, 'Rinse the rice.\nTemper the cumin in ghee.');
  second = await written(pupil, 'Cook on a low flame.');
  await call('POST', `/api/records/${first}/review/sign-off`, teacher, {
    rating: 4,
    marksAwarded: 8.5,
    feedback: 'Good tempering; season earlier.',
  });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J8: the printed journal', () => {
  it('lists the student’s own submitted records to choose from (J8.1)', async () => {
    const list = (await call('GET', '/api/journal/records', pupil)).json<{
      records: { id: string; photos: number }[];
    }>().records;
    expect(list.map((r) => r.id)).toEqual(expect.arrayContaining([first, second]));
    expect(list.find((r) => r.id === first)?.photos).toBe(1);
    const theirs = (await call('GET', '/api/journal/records', classmate)).json<{
      records: { id: string }[];
    }>().records;
    expect(theirs.map((r) => r.id)).not.toContain(first);
  });

  it('prints every paper-sheet field, the review, sign-offs and signature spaces (J8.2)', async () => {
    const { text, pages, seconds } = await exported([first, second]);
    const record = (await call('GET', `/api/records/${first}`, pupil)).json<{
      sheetNo: number;
      dishName: string;
    }>();
    for (const expected of [
      'Food Production Journal',
      'Index',
      'Synthetic Person',
      urn,
      `Sheet ${record.sheetNo}`,
      record.dishName,
      'Hotel management',
      'Batch J',
      'Pax',
      'Cooking time (min)',
      '35',
      'Temperature (°C)',
      '180',
      'Sl. No.',
      rice,
      'Washed twice',
      'Mise en place',
      'Rinse the rice.',
      'Temper the cumin in ghee.',
      'Yield (portions)',
      '150 g',
      'Rest the rice before plating.',
      'Courtesy: Chef Asha',
      "Chef's feedback",
      'Good tempering; season earlier.',
      'Rating: 4 of 5',
      'Marks: 8.5 / 10',
      'Signed digitally by Synthetic Person',
      'Signature',
      'Date',
      'Cook on a low flame.',
    ])
      // Field labels print in capitals.
      expect(text.toLowerCase()).toContain(expected.toLowerCase());
    // Sheets from before any rate was set print no cost at all (Phase 15b).
    expect(text.toLowerCase()).not.toContain('ingredient cost');
    expect(pages).toBeGreaterThanOrEqual(4);
    // ADR-0006: well inside 10 s for two dishes.
    expect(seconds).toBeLessThan(10);
    const list = (await call('GET', '/api/journal/exports', pupil)).json<{
      exports: { status: string; pageCount: number; records: number }[];
    }>().exports;
    expect(list[0]).toMatchObject({ status: 'ready', records: 2, pageCount: pages });
    const inbox = (await call('GET', '/api/notifications', pupil)).json<{
      items: { type: string; link: string }[];
    }>().items;
    expect(inbox.find((n) => n.type === 'export_ready')?.link).toBe('/journal');
  });

  it('prints the practical’s menu as it was when the sheet was submitted (audit A65)', async () => {
    // A student of their own: the pupil's journals an hour are counted by the tests below.
    const student = await newPerson(a, 'student');
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({ batch_id: batchId, user_id: student.id, member_kind: 'student' })
        .execute(),
    );
    const cookie = (await signIn(app, a, student)).cookie;
    const id = await written(cookie, 'Simmer the milk.');
    const later = `Kheer ${tag()}`;
    const laterId = (
      await call('POST', '/api/catalogue/dishes', boss, {
        code: `K-${tag()}`,
        name: later,
        basePax: 4,
        lines: [{ ingredientId: riceId, quantity: 100, unitId: grams }],
      })
    ).json<{ id: string }>().id;
    const { dishName } = (await call('GET', `/api/records/${id}`, cookie)).json<{
      dishName: string;
    }>();
    // A dish put on the practical's menu after the sheet went in.
    await runWithTenant(a.id, async () => {
      const { session_id } = await db
        .selectFrom('work_records')
        .select('session_id')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      await db
        .insertInto('session_items')
        .values({ session_id, dish_id: laterId, position: 9 })
        .execute();
    });
    const { text } = await exported([id], 'mise', cookie);
    expect(text.toLowerCase()).toContain(`menu ${dishName.toLowerCase()}`);
    expect(text).not.toContain(later);
  });

  it('prints a student’s text as written, never as Typst markup (ASVS V1.3.7)', async () => {
    const record = await written(
      pupil,
      'Fold *gently* with #strong[care], $x^2$ and #read(/etc/hosts); = no heading here.',
    );
    const { text } = await exported([record]);
    for (const literal of [
      '*gently*',
      '#strong[care]',
      '$x^2$',
      '#read(/etc/hosts)',
      '= no heading',
    ])
      expect(text).toContain(literal);
  });

  it('leaves out marks and ratings the college hides from students (J8.3)', async () => {
    await setting('marking.show_marks', false);
    try {
      const { text } = await exported([first]);
      expect(text).toContain('Rating: 4 of 5');
      expect(text).not.toContain('Marks:');
      expect(text).not.toContain('8.5');
    } finally {
      await runWithTenant(a.id, () =>
        db.deleteFrom('tenant_settings').where('key', '=', 'marking.show_marks').execute(),
      );
    }
  });

  it('prints each line’s rate and amount and the sheet’s cost, as saved (Phase 15b)', async () => {
    // ₹95 for 200 g of rice: the dish's 200 g cost ₹95.00, ₹23.75 a portion at 4 pax.
    const rated = await call('POST', `/api/catalogue/ingredients/${riceId}/rates`, boss, {
      pricePaise: 9500,
      quantity: 200,
      unitId: grams,
    });
    expect(rated.statusCode).toBe(200);
    // The classmate's own sheet and export: a student's exports are limited per hour.
    const costed = await written(classmate, 'Cook with the rate known.');
    const { text } = await exported([costed], 'mise', classmate);
    for (const expected of [
      'Rate',
      'Amount',
      '₹95.00 / 200 g',
      'Ingredient cost',
      'Per portion',
      '₹23.75',
    ])
      expect(text.toLowerCase()).toContain(expected.toLowerCase());
  });

  it('prints an activity’s covers, materials, procedure and observations, with no costing (J4.14, ADR-0028)', async () => {
    const t = tag();
    const pc = (await call('GET', '/api/catalogue/units', boss))
      .json<{ id: string; code: string }[]>()
      .find((u) => u.code === 'pc')?.id;
    const plate = (
      await call('POST', '/api/catalogue/ingredients', boss, {
        name: `Dinner plate ${t}`,
        defaultUnitId: pc,
        kind: 'material',
      })
    ).json<{ id: string }>().id;
    const activity = (
      await call('POST', '/api/catalogue/dishes', boss, {
        kind: 'activity',
        code: `TS-${t}`,
        name: `Table setup ${t}`,
        basePax: 4,
        method: 'Cloth, then plates.',
        lines: [{ ingredientId: plate, quantity: 4, unitId: pc }],
      })
    ).json<{ id: string }>().id;
    const sessionId = (
      await call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId,
        scheduledOn: todayIn('Asia/Kolkata'),
        startTime: '08:00',
        dishIds: [activity],
      })
    ).json<{ id: string }>().id;
    const id = (
      await call('POST', '/api/records', classmate, { sessionId, dishId: activity })
    ).json<{ id: string }>().id;
    await call('PATCH', `/api/records/${id}`, classmate, {
      method: 'Laid four covers: cloth, plates, cutlery, glasses.',
      notes: 'The cloth hung evenly.',
    });
    expect((await call('POST', `/api/records/${id}/submit`, classmate)).statusCode).toBe(200);
    const { text } = await exported([id], 'mise', classmate);
    for (const expected of [
      `Table setup ${t}`,
      'Covers',
      'Materials used',
      `Dinner plate ${t}`,
      'Procedure followed',
      'Laid four covers',
      'Observations',
    ])
      // Labels print in capitals.
      expect(text.toLowerCase()).toContain(expected.toLowerCase());
    for (const absent of ['Ingredient cost', 'Cooking time', 'Mise en place', 'Per portion'])
      expect(text.toLowerCase()).not.toContain(absent.toLowerCase());
  });

  it('renders each of the three designs', async () => {
    for (const template of ['pass', 'glasshouse']) {
      const { text } = await exported([second], template);
      expect(text).toContain('Cook on a low flame.');
    }
  });

  it('exports only the student’s own submitted records, and serves the file only to them (J8.5)', async () => {
    const draft = (
      await call('POST', '/api/records', classmate, {
        sessionId: (
          await call('POST', '/api/sessions', boss, {
            kind: 'kitchen_lab',
            batchId,
            scheduledOn: todayIn('Asia/Kolkata'),
            startTime: '08:00',
            dishIds: [dish],
          })
        ).json<{ id: string }>().id,
        dishId: dish,
      })
    ).json<{ id: string }>().id;
    // Another student's record, and the student's own draft: refused.
    expect(
      (
        await call('POST', '/api/journal/exports', classmate, {
          template: 'mise',
          recordIds: [first],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call('POST', '/api/journal/exports', classmate, {
          template: 'mise',
          recordIds: [draft],
        })
      ).statusCode,
    ).toBe(400);
    const { exportId } = await exported([second]);
    expect((await call('GET', `/api/journal/exports/${exportId}/file`, classmate)).statusCode).toBe(
      404,
    );
    expect((await call('GET', `/api/journal/exports/${exportId}/file`, teacher)).statusCode).toBe(
      403,
    );
  });

  it('expires a file after its 30 days and makes it again on request (J8.4)', async () => {
    const { exportId } = await exported([second]);
    await runWithTenant(a.id, () =>
      db
        .updateTable('pdf_exports')
        .set({ expires_at: new Date(Date.now() - 1000) })
        .where('id', '=', exportId)
        .execute(),
    );
    const listed = (await call('GET', '/api/journal/exports', pupil)).json<{
      exports: { id: string; status: string }[];
    }>().exports;
    expect(listed.find((e) => e.id === exportId)?.status).toBe('expired');
    expect((await call('GET', `/api/journal/exports/${exportId}/file`, pupil)).statusCode).toBe(
      410,
    );
    const again = await call('POST', `/api/journal/exports/${exportId}/again`, pupil);
    expect(again.json<{ status: string }>().status).toBe('queued');
    await runWithTenant(a.id, () =>
      renderExport({ db, storage: app.storage, typst, tenantId: a.id }, exportId),
    );
    expect((await call('GET', `/api/journal/exports/${exportId}/file`, pupil)).statusCode).toBe(
      200,
    );
    // A ready one is not made again.
    expect((await call('POST', `/api/journal/exports/${exportId}/again`, pupil)).statusCode).toBe(
      409,
    );
  });

  it('prints only the student’s own submitted records, whatever the export lists', async () => {
    const theirs = await written(classmate, 'A method from another student.');
    const draft = (
      await call('POST', '/api/records', pupil, {
        sessionId: (
          await call('POST', '/api/sessions', boss, {
            kind: 'kitchen_lab',
            batchId,
            scheduledOn: todayIn('Asia/Kolkata'),
            startTime: '08:00',
            dishIds: [dish],
          })
        ).json<{ id: string }>().id,
        dishId: dish,
      })
    ).json<{ id: string }>().id;
    await call('PATCH', `/api/records/${draft}`, pupil, { method: 'A draft method.' });
    const created = await call('POST', '/api/journal/exports', pupil, {
      template: 'mise',
      recordIds: [second],
    });
    const exportId = created.json<{ id: string }>().id;
    // As if the list had changed after it was checked: a draft and another student's record.
    await runWithTenant(a.id, () =>
      db
        .insertInto('pdf_export_items')
        .values([
          { export_id: exportId, record_id: theirs, position: 1 },
          { export_id: exportId, record_id: draft, position: 2 },
        ])
        .execute(),
    );
    await runWithTenant(a.id, () =>
      renderExport({ db, storage: app.storage, typst, tenantId: a.id }, exportId),
    );
    const file = await call('GET', `/api/journal/exports/${exportId}/file`, pupil);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(file.rawPayload)), {
      mergePages: true,
    });
    expect(text).toContain('Cook on a low flame.');
    expect(text).not.toContain('A method from another student.');
    expect(text).not.toContain('A draft method.');
  });

  it('shows an export that never finished as failed, and makes it again', async () => {
    const created = await call('POST', '/api/journal/exports', pupil, {
      template: 'mise',
      recordIds: [second],
    });
    const exportId = created.json<{ id: string }>().id;
    // The worker never got to it (stopped, killed, out of time): eleven minutes on, it is failed.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 11 * 60_000);
      const listed = (await call('GET', '/api/journal/exports', pupil)).json<{
        exports: { id: string; status: string; error: string | null }[];
      }>().exports;
      expect(listed.find((e) => e.id === exportId)).toMatchObject({
        status: 'failed',
        error: 'The journal took too long to make. Make it again.',
      });
      const again = await call('POST', `/api/journal/exports/${exportId}/again`, pupil);
      expect(again.statusCode).toBe(200);
    } finally {
      vi.useRealTimers();
    }
    // Back on the real clock: queued again for the worker.
    const now = (await call('GET', '/api/journal/exports', pupil)).json<{
      exports: { id: string; status: string }[];
    }>().exports;
    expect(now.find((e) => e.id === exportId)?.status).toBe('queued');
  });

  it('tells the student when a journal cannot be made', async () => {
    const created = await call('POST', '/api/journal/exports', pupil, {
      template: 'mise',
      recordIds: [second],
    });
    const exportId = created.json<{ id: string }>().id;
    await runWithTenant(a.id, () => markExportFailed(db, exportId));
    const listed = (await call('GET', '/api/journal/exports', pupil)).json<{
      exports: { id: string; status: string; error: string }[];
    }>().exports;
    expect(listed.find((e) => e.id === exportId)).toMatchObject({ status: 'failed' });
    const inbox = (await call('GET', '/api/notifications', pupil)).json<{
      items: { type: string }[];
    }>().items;
    expect(inbox.some((n) => n.type === 'export_failed')).toBe(true);
  });
});

// Last in the file: these use up the pupil's hour.
describe('the journal limit per student (ASVS V2.4.1)', () => {
  it('counts requests, not files the night job has touched; one of several at once; made again too', async () => {
    const me = (await call('GET', '/api/me', pupil)).json<{ id: string }>().id;
    const before = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('actor_id', '=', me)
        .where('action', '=', 'journal.export_requested')
        .executeTakeFirstOrThrow(),
    );
    // Ten old files the night job has just marked expired: not ten journals made this hour.
    await runWithTenant(a.id, () =>
      db
        .insertInto('pdf_exports')
        .values(
          Array.from({ length: 10 }, () => ({
            user_id: me,
            template_key: 'mise',
            status: 'expired',
          })),
        )
        .execute(),
    );
    // One place left this hour, and three requests at the same moment, each from its own sign-in:
    // one gets it.
    await setting('journal.per_hour', Number(before.n) + 1);
    const cookies = await Promise.all(
      [1, 2, 3].map(async () => (await signIn(app, a, pupilPerson)).cookie),
    );
    const answers = await Promise.all(
      cookies.map((cookie) =>
        call('POST', '/api/journal/exports', cookie, { template: 'mise', recordIds: [first] }),
      ),
    );
    expect(answers.map((r) => r.statusCode).toSorted((x, y) => x - y)).toEqual([200, 429, 429]);
    expect(answers.find((r) => r.statusCode === 429)?.json<{ error: string }>().error).toBe(
      'too_many_journals',
    );
    // Making one again counts as well.
    const made = answers.find((r) => r.statusCode === 200)?.json<{ id: string }>().id ?? '';
    const again = await call('POST', `/api/journal/exports/${made}/again`, pupil);
    expect(again.statusCode).toBe(429);
  });
});

describe('journal files (audit A93, A34)', () => {
  // The limit test above leaves no room this hour.
  beforeAll(() => setting('journal.per_hour', 100));

  it('leaves no file behind when the finished journal cannot be recorded', async () => {
    // A sign-in of its own: the route's limit per session is spent by the tests above.
    const cookie = (await signIn(app, a, pupilPerson)).cookie;
    const created = await call('POST', '/api/journal/exports', cookie, {
      template: 'mise',
      recordIds: [second],
    });
    expect(created.statusCode).toBe(200);
    const exportId = created.json<{ id: string }>().id;
    const put = app.storage.put.bind(app.storage);
    const stored: string[] = [];
    // The store takes the PDF; then the database refuses its row (its id is already taken).
    const spy = vi.spyOn(app.storage, 'put').mockImplementation(async (key, bytes) => {
      await put(key, bytes);
      const id = /\/exports\/([^/]+)\//.exec(key)?.[1];
      if (!id) return;
      stored.push(key);
      await runWithTenant(a.id, () =>
        db
          .insertInto('media')
          .values({
            id,
            kind: 'pdf_export',
            byte_size: 1,
            object_key: `${key}.taken`,
            content_type: 'application/pdf',
            status: 'deleted',
          })
          .execute(),
      );
    });
    try {
      await expect(
        runWithTenant(a.id, () =>
          renderExport({ db, storage: app.storage, typst, tenantId: a.id }, exportId),
        ),
      ).rejects.toThrow(/duplicate key/);
    } finally {
      spy.mockRestore();
    }
    expect(stored).toHaveLength(1);
    expect(await app.storage.get(stored[0] ?? '')).toBeNull();
  });
  it('makes a journal again without a photo taken down while it was being made (review of A35)', async () => {
    const cookie = (await signIn(app, a, pupilPerson)).cookie;
    const record = await written(cookie, 'Taken down while printing.');
    const created = await call('POST', '/api/journal/exports', cookie, {
      template: 'mise',
      recordIds: [record],
    });
    expect(created.statusCode).toBe(200);
    const exportId = created.json<{ id: string }>().id;
    const get = app.storage.get.bind(app.storage);
    let takenDown = false;
    // The worker has read the photo when the professor takes it down.
    const spy = vi.spyOn(app.storage, 'get').mockImplementation(async (key) => {
      const bytes = await get(key);
      if (!takenDown && key.includes('/photos/')) {
        takenDown = true;
        await runWithTenant(a.id, () =>
          db
            .updateTable('media')
            .set({ status: 'taken_down' })
            .where('object_key', '=', key)
            .execute(),
        );
      }
      return bytes;
    });
    try {
      await runWithTenant(a.id, () =>
        renderExport({ db, storage: app.storage, typst, tenantId: a.id }, exportId),
      );
    } finally {
      spy.mockRestore();
    }
    expect(takenDown).toBe(true);
    const file = await call('GET', `/api/journal/exports/${exportId}/file`, cookie);
    expect(file.statusCode).toBe(200);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(file.rawPayload)), {
      mergePages: true,
    });
    expect(text).toContain('Taken down while printing.');
    // The photo's credit is printed beside it: gone with it.
    expect(text).not.toContain('Chef Asha');
  });

  it('removes the old file of a journal made again after it expired, the same night (audit A34)', async () => {
    const cookie = (await signIn(app, a, pupilPerson)).cookie;
    const { exportId } = await exported([second], 'mise', cookie);
    const old = await runWithTenant(a.id, async () => {
      const row = await db
        .selectFrom('pdf_exports as e')
        .innerJoin('media as m', 'm.id', 'e.media_id')
        .select(['m.id', 'm.object_key'])
        .where('e.id', '=', exportId)
        .executeTakeFirstOrThrow();
      // Its 30 days are over, and the night has not run yet.
      const past = new Date(Date.now() - 1000);
      await db
        .updateTable('pdf_exports')
        .set({ expires_at: past })
        .where('id', '=', exportId)
        .execute();
      await db.updateTable('media').set({ delete_after: past }).where('id', '=', row.id).execute();
      return row;
    });
    const again = await call('POST', `/api/journal/exports/${exportId}/again`, cookie);
    expect(again.json<{ status: string }>().status).toBe('queued');
    await runWithTenant(a.id, () => runRetention({ db, storage: app.storage }, new Date()));
    const left = await runWithTenant(a.id, () =>
      db.selectFrom('media').select('id').where('id', '=', old.id).executeTakeFirst(),
    );
    expect(left).toBeUndefined();
    expect(await app.storage.get(old.object_key)).toBeNull();
  });
  it('refuses a journal with more photos than one render can hold, and says so (audit A33)', async () => {
    const cookie = (await signIn(app, a, pupilPerson)).cookie;
    const record = await written(cookie, 'Many photos.');
    const made = await call('POST', '/api/journal/exports', cookie, {
      template: 'mise',
      recordIds: [record],
    });
    expect(made.statusCode).toBe(200);
    const exportId = made.json<{ id: string }>().id;
    await runWithTenant(a.id, async () => {
      await db
        .updateTable('pdf_exports')
        .set({ status: 'failed' })
        .where('id', '=', exportId)
        .execute();
      // 120 more photos on the record: 121 in all.
      await db
        .insertInto('media')
        .values(
          Array.from({ length: 120 }, () => {
            const id = uuidv7();
            return {
              id,
              kind: 'dish_photo',
              entity_type: 'work_record',
              entity_id: record,
              object_key: `${a.id}/photos/${id}/screen.jpg`,
              content_type: 'image/jpeg',
              byte_size: 1,
              status: 'ready',
            };
          }),
        )
        .execute();
    });
    const refused = await call('POST', '/api/journal/exports', cookie, {
      template: 'mise',
      recordIds: [record],
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({
      error: 'too_many_photos',
      message:
        'These records have 121 photos, and one journal takes up to 120. Choose fewer records.',
    });
    const again = await call('POST', `/api/journal/exports/${exportId}/again`, cookie);
    expect(again.statusCode).toBe(400);
    expect(again.json<{ error: string }>().error).toBe('too_many_photos');
    expect(
      (await call('GET', '/api/journal/records', cookie))
        .json<{ records: { id: string; photos: number }[] }>()
        .records.find((r) => r.id === record)?.photos,
    ).toBe(121);
  });
  it('sends the file as it is read from storage, never held whole (audit A32)', async () => {
    const cookie = (await signIn(app, a, pupilPerson)).cookie;
    const read: string[] = [];
    const get = app.storage.get.bind(app.storage);
    const spy = vi.spyOn(app.storage, 'get').mockImplementation(async (key) => {
      if (key.includes('/exports/')) read.push(key);
      return get(key);
    });
    try {
      const { pages } = await exported([second], 'mise', cookie);
      expect(pages).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
    expect(read).toEqual([]);
  });
});
