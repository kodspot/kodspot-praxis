// Phase 23c, a function's official paper: the plan issued as numbered versions, the signed-copy
// tick on the version that was signed, the prospectus as a PDF, and a period's prospectuses as
// one paper (Kishan, 24 Dec 2026), through the API.
import { runWithTenant } from '@praxis/db';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDbs,
  db,
  platformDb,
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
let chef: string;
let pupil: string;
let foreignBoss: string;
let fid: string;

type Method = 'GET' | 'POST' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object, college = a) =>
  app.inject(college.host, { method, url, cookie, ...(payload ? { payload } : {}) });

const lunch = {
  nature: 'Lunch',
  partyName: 'Synthetic Traders',
  billTo: 'Synthetic Traders, 4 Test Road',
  bookedBy: null,
  partyMobile: '9876543210',
  idCopyCollected: true,
  paymentMode: 'Cheque',
  pricePaise: 35_000,
  heldOn: '2031-05-23',
  startTime: '12:30',
  endTime: '14:00',
  bookedOn: '2031-05-22',
  labId: null,
  venue: 'Basic Training Restaurant',
  seating: 'Buffet',
  paxMin: 15,
  paxMax: 20,
  service: 'Buffet',
  vips: null,
  specialArrangements: null,
  entranceExit: null,
  visitorBook: null,
  flowers: null,
  otherArrangements: null,
  note: null,
  menu: ['Lemon coriander soup', 'Jeera rice'],
};
interface Papers {
  versions: { no: number; issuedBy: string; signedAt: string | null; signedBy: string | null }[];
  inForce: boolean;
  pending: boolean;
  mayIssue: boolean;
}
const papers = async (id = fid, cookie = boss) =>
  (await call('GET', `/api/functions/${id}/versions`, cookie)).json<Papers>();
const updatedAt = async (id = fid) =>
  (await call('GET', `/api/functions/${id}`, boss)).json<{ updatedAt: string }>().updatedAt;
const save = async (changes: object, id = fid) =>
  call('PUT', `/api/functions/${id}`, boss, {
    ...lunch,
    ...changes,
    updatedAt: await updatedAt(id),
  });
const permit = async (id = fid) => {
  await call('POST', `/api/functions/${id}/send`, boss);
  return call('POST', `/api/functions/${id}/decide`, boss, {
    decision: 'permit',
    updatedAt: await updatedAt(id),
  });
};
const issue = (id = fid, cookie = boss) => call('POST', `/api/functions/${id}/issue`, cookie);
const tick = (no: number, signed: boolean, cookie = boss) =>
  call('POST', `/api/functions/${fid}/versions/${no}/signed`, cookie, { signed });
/** The pages of a PDF Typst wrote. */
const pages = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g)?.length;

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  const [principal, cook, student, foreign] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'chef'),
    newPerson(a, 'student'),
    newPerson(b, 'principal'),
  ]);
  [boss, chef, foreignBoss] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, cook),
    strongSession(app, b, foreign),
  ]);
  pupil = (await signIn(app, a, student)).cookie;
  await call('PUT', '/api/settings/functions', boss, { enabled: true });
  await call('PUT', '/api/settings/functions', foreignBoss, { enabled: true }, b);
  fid = (await call('POST', '/api/functions', boss, lunch)).json<{ id: string }>().id;
  // The chef and the student are on it: the paper is still not theirs to read.
  const duties = (await call('GET', '/api/functions/duties', boss)).json<
    { id: string; name: string }[]
  >();
  const service = duties.find((d) => d.name === 'Service')?.id;
  for (const person of [cook, student])
    await call('PUT', `/api/functions/${fid}/team/${person.id}`, boss, { dutyId: service });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

/** What a PDF says, on one line. */
const textOf = async (url: string) =>
  (
    await extractText(
      await getDocumentProxy(new Uint8Array((await call('GET', url, boss)).rawPayload)),
      { mergePages: true },
    )
  ).text.replaceAll(/\s+/g, ' ');

describe('Phase 23c: a banquet order’s prospectus', () => {
  it('issues only what the principal has permitted, as numbered versions', async () => {
    expect(await papers()).toEqual({
      versions: [],
      inForce: false,
      pending: true,
      mayIssue: false,
    });
    expect((await issue()).statusCode).toBe(409);
    await permit();
    expect(await papers()).toMatchObject({ inForce: true, pending: true, mayIssue: true });
    expect((await issue()).json()).toEqual({ no: 1 });
    // Nothing changed: there is no version 2 of the same paper.
    expect(await papers()).toMatchObject({ pending: false, mayIssue: false });
    const again = await issue();
    expect(again.statusCode).toBe(409);
    expect(again.json<{ message: string }>().message).toContain('since version 1');

    // The menu changes: the plan is ahead of the paper, and version 2 follows.
    await save({ menu: ['Lemon coriander soup', 'Jeera rice', 'Dal tadka'] });
    expect(await papers()).toMatchObject({ pending: true, mayIssue: true });
    expect((await issue()).json()).toEqual({ no: 2 });
    expect((await papers()).versions.map((v) => v.no)).toEqual([1, 2]);

    // A change that waits for the principal is not issued until it is permitted.
    await save({ menu: ['Lemon coriander soup', 'Jeera rice', 'Dal tadka'], heldOn: '2031-05-24' });
    expect(await papers()).toMatchObject({ inForce: true, pending: true, mayIssue: false });
    const early = await issue();
    expect(early.statusCode).toBe(409);
    expect(early.json<{ message: string }>().message).toContain('waits for the principal');
    await call('POST', `/api/functions/${fid}/decide`, boss, {
      decision: 'permit',
      updatedAt: await updatedAt(),
    });
    expect((await issue()).json()).toEqual({ no: 3 });
  });

  it('ticks the signed copy on the version that was signed', async () => {
    expect((await tick(2, true)).statusCode).toBe(200);
    const seen = await papers();
    expect(seen.versions.map((v) => [v.no, v.signedAt !== null])).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);
    expect(seen.versions[1]?.signedBy).toBe('Synthetic Person');
    expect((await tick(2, false)).statusCode).toBe(200);
    expect((await papers()).versions[1]?.signedAt).toBeNull();
    expect((await tick(9, true)).statusCode).toBe(404);
    expect((await tick(1, true, chef)).statusCode).toBe(403);
  });

  it('keeps the paper from the team and from another college', async () => {
    for (const cookie of [chef, pupil]) {
      expect((await call('GET', `/api/functions/${fid}/versions`, cookie)).statusCode).toBe(404);
      expect((await call('GET', `/api/functions/${fid}/prospectus`, cookie)).statusCode).toBe(404);
      expect(
        (await call('GET', '/api/functions/prospectuses?from=2031-05-01&to=2031-05-31', cookie))
          .statusCode,
      ).toBe(404);
      expect((await issue(fid, cookie)).statusCode).toBe(403);
    }
    for (const url of [
      `/api/functions/${fid}/versions`,
      `/api/functions/${fid}/prospectus?version=1`,
    ])
      expect((await call('GET', url, foreignBoss, undefined, b)).statusCode).toBe(404);
    expect(
      (await call('POST', `/api/functions/${fid}/issue`, foreignBoss, undefined, b)).statusCode,
    ).toBe(404);
  });

  it('prints a version, and the working plan, as a PDF of one page', async () => {
    for (const url of [
      `/api/functions/${fid}/prospectus?version=1`,
      `/api/functions/${fid}/prospectus`,
    ]) {
      const pdf = await call('GET', url, boss);
      expect(pdf.statusCode).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.headers['cache-control']).toBe('private, no-store');
      expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pages(pdf.rawPayload)).toBe(1);
    }
    expect((await call('GET', `/api/functions/${fid}/prospectus?version=9`, boss)).statusCode).toBe(
      404,
    );
  });

  it('carries the number and the stamp onto every page of a prospectus that runs over (audit A66)', async () => {
    const long = (
      await call('POST', '/api/functions', boss, {
        ...lunch,
        heldOn: '2031-09-01',
        menu: Array.from({ length: 80 }, (_, i) => `Synthetic dish ${i + 1}`),
      })
    ).json<{ id: string }>().id;
    const { number } = (await call('GET', `/api/functions/${long}`, boss)).json<{
      number: string;
    }>();
    const pdf = await call('GET', `/api/functions/${long}/prospectus`, boss);
    expect(pdf.statusCode).toBe(200);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf.rawPayload)), {
      mergePages: false,
    });
    expect(text.length).toBeGreaterThan(1);
    // The page with the Registrar's box is no unnamed permission.
    for (const page of text) {
      expect(page).toContain(number);
      expect(page).toContain('DRAFT');
    }
  });

  it('prints a period’s prospectuses as one paper, one banquet order a page, without the drafts', async () => {
    // A second function in the month, permitted but never issued; and a draft, which is left out.
    const second = (
      await call('POST', '/api/functions', boss, { ...lunch, heldOn: '2031-05-10' })
    ).json<{ id: string }>().id;
    await permit(second);
    await call('POST', '/api/functions', boss, { ...lunch, heldOn: '2031-05-12' });
    const month = await call(
      'GET',
      '/api/functions/prospectuses?from=2031-05-01&to=2031-05-31',
      boss,
    );
    expect(month.statusCode).toBe(200);
    expect(month.headers['content-disposition']).toContain(
      'prospectuses-2031-05-01-to-2031-05-31.pdf',
    );
    expect(pages(month.rawPayload)).toBe(2);
    // A day with nothing, and a period the wrong way round.
    expect(
      (await call('GET', '/api/functions/prospectuses?from=2031-01-01&to=2031-01-01', boss))
        .statusCode,
    ).toBe(404);
    expect(
      (await call('GET', '/api/functions/prospectuses?from=2031-05-31&to=2031-05-01', boss))
        .statusCode,
    ).toBe(400);
    expect(
      (await call('GET', '/api/functions/prospectuses?from=0000-01-01&to=2031-05-01', boss))
        .statusCode,
    ).toBe(400);
  });

  it('says a withdrawn banquet order’s paper no longer stands, and still prints it for the record', async () => {
    await call('POST', `/api/functions/${fid}/withdraw`, boss, { reason: 'Inspection that day' });
    expect(await papers()).toMatchObject({ inForce: false, mayIssue: false });
    expect((await issue()).statusCode).toBe(409);
    expect((await call('GET', `/api/functions/${fid}/prospectus?version=3`, boss)).statusCode).toBe(
      200,
    );
  });

  it('asks for a new version once it is permitted again: the old one cites a permission that ended (review)', async () => {
    // Permitted again with not a word of the plan changed.
    expect((await permit()).json()).toEqual({ status: 'permitted' });
    // Version 3 was issued under the permission that was withdrawn: the plan is ahead of it.
    expect(await papers()).toMatchObject({ inForce: true, pending: true, mayIssue: true });
    expect((await issue()).json()).toEqual({ no: 4 });
    expect(await papers()).toMatchObject({ pending: false, mayIssue: false });
  });

  it('lets the principal alone set the notes printed on every prospectus', async () => {
    const setup = async () =>
      (await call('GET', '/api/functions/setup', boss)).json<{
        printNotes: string;
        numberPrefix: string;
      }>();
    expect((await setup()).printNotes).toContain('for training purposes only');
    await call('PUT', '/api/functions/setup', boss, {
      numberPrefix: 'TEST',
      printNotes: 'Our own note.',
    });
    expect(await setup()).toMatchObject({ numberPrefix: 'TEST', printNotes: 'Our own note.' });
    // An older screen that sends only the prefix leaves the notes as they are.
    await call('PUT', '/api/functions/setup', boss, { numberPrefix: '' });
    expect(await setup()).toMatchObject({ numberPrefix: '', printNotes: 'Our own note.' });
    // An issued version keeps the notes it was issued with (audit A40).
    const kept = await runWithTenant(a.id, () =>
      db
        .selectFrom('function_versions')
        .select('snapshot')
        .where('function_id', '=', fid)
        .orderBy('version_no', 'desc')
        .executeTakeFirstOrThrow(),
    );
    expect(Reflect.get(Object(kept.snapshot), 'notes')).toEqual(
      expect.arrayContaining([expect.stringContaining('for training purposes only')]),
    );
    // And prints with them now that the college's notes are different.
    const printed = await call('GET', `/api/functions/${fid}/prospectus?version=4`, boss);
    expect(printed.statusCode).toBe(200);
    // A version issued before versions kept their notes (its snapshot has none) still prints,
    // with the college's notes of today (review).
    const old = await platformDb
      .selectFrom('function_versions')
      .select(['snapshot', 'issued_by'])
      .where('function_id', '=', fid)
      .where('version_no', '=', 4)
      .executeTakeFirstOrThrow();
    const withoutNotes: unknown = JSON.parse(JSON.stringify(old.snapshot), (key, value: unknown) =>
      key === 'notes' ? undefined : value,
    );
    await platformDb
      .insertInto('function_versions')
      .values({
        tenant_id: a.id,
        function_id: fid,
        version_no: 99,
        snapshot: JSON.stringify(withoutNotes),
        issued_by: old.issued_by,
      })
      .execute();
    const legacy = await call('GET', `/api/functions/${fid}/prospectus?version=99`, boss);
    expect(legacy.statusCode).toBe(200);
    expect(pages(legacy.rawPayload)).toBe(1);
  });

  // Phase 25: the kitchen works from the paper too, and a dish may be for some of the guests only.
  it('prints for how many a line is, when that is not everyone', async () => {
    const made = (
      await call('POST', '/api/functions', boss, {
        ...lunch,
        paxMax: 100,
        menu: [
          { name: 'Synthetic pulao' },
          { name: 'Synthetic kebab', pax: 40 },
          { name: 'Synthetic halwa', pax: 100 },
        ],
      })
    ).json<{ id: string }>().id;
    const paper = await textOf(`/api/functions/${made}/prospectus`);
    expect(paper).toContain('Synthetic pulao Synthetic kebab (for 40) Synthetic halwa');
    expect(paper).not.toContain('(for 100)');
  });

  it('prints an issued version with the names it was issued under, and the working plan with today’s (audit A65)', async () => {
    const { inChargeId } = (await call('GET', `/api/functions/${fid}`, boss)).json<{
      inChargeId: string;
    }>();
    const { name } = await platformDb
      .selectFrom('users')
      .select('name')
      .where('id', '=', inChargeId)
      .executeTakeFirstOrThrow();
    // In charge, permitted and issued by the principal, whose name is corrected afterwards.
    await platformDb
      .updateTable('users')
      .set({ name: 'Corrected Principal' })
      .where('id', '=', inChargeId)
      .execute();
    const issued = await textOf(`/api/functions/${fid}/prospectus?version=4`);
    expect(issued).toContain(`In charge ${name}`);
    expect(issued).toContain(`Permitted in Praxis by ${name}`);
    expect(issued).toContain(`by ${name}.`);
    expect(issued).not.toContain('Corrected Principal');
    expect(await textOf(`/api/functions/${fid}/prospectus`)).toContain('Corrected Principal');
    // A version issued before names were kept prints with the names of today.
    const four = await platformDb
      .selectFrom('function_versions')
      .select(['snapshot', 'issued_by'])
      .where('function_id', '=', fid)
      .where('version_no', '=', 4)
      .executeTakeFirstOrThrow();
    const nameless: unknown = JSON.parse(JSON.stringify(four.snapshot), (key, value: unknown) =>
      ['inChargeName', 'permittedByName', 'issuedByName'].includes(key) ? undefined : value,
    );
    await platformDb
      .insertInto('function_versions')
      .values({
        tenant_id: a.id,
        function_id: fid,
        version_no: 98,
        snapshot: JSON.stringify(nameless),
        issued_by: four.issued_by,
      })
      .execute();
    const old = await textOf(`/api/functions/${fid}/prospectus?version=98`);
    expect(old).toContain('In charge Corrected Principal');
    expect(old).toContain('by Corrected Principal.');
  });
});
