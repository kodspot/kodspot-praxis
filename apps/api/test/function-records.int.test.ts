// Phase 23d and 23e, what a function leaves behind: closing it person by person, each person's
// record of functions, the register, the report of who did what, and the stores' view of the
// functions to come (Kishan, 24 Dec 2026), through the API.
import { runWithTenant } from '@praxis/db';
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
  type Person,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let b: College;
let principal: Person;
let cook: Person;
let one: Person;
let two: Person;
let prof: Person;
let boss: string;
let chef: string;
let first: string;
let second: string;
let stranger: string;
let teacher: string;
let keeper: string;
let foreignBoss: string;
let fid: string;
const duty: Record<string, string> = {};

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const call = (method: Method, url: string, cookie: string, payload?: object, college = a) =>
  app.inject(college.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const day = (plus = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(Date.now() + plus * 86_400_000),
  );
const lunch = {
  nature: 'Lunch',
  partyName: 'Synthetic Traders',
  billTo: 'Synthetic Traders, 4 Test Road',
  bookedBy: null,
  partyMobile: '9876543210',
  idCopyCollected: true,
  paymentMode: null,
  pricePaise: 35_000,
  heldOn: day(),
  startTime: '12:30',
  endTime: '14:00',
  bookedOn: null,
  labId: null,
  venue: 'Basic Training Restaurant',
  seating: null,
  paxMin: null,
  paxMax: 20,
  service: 'Buffet',
  vips: null,
  specialArrangements: null,
  entranceExit: null,
  visitorBook: null,
  flowers: null,
  otherArrangements: null,
  note: null,
  menu: ['Jeera rice'],
};
const make = async (changes: object = {}) =>
  (await call('POST', '/api/functions', boss, { ...lunch, ...changes })).json<{ id: string }>().id;
const permit = async (id: string) => {
  await call('POST', `/api/functions/${id}/send`, boss);
  const updatedAt = (await call('GET', `/api/functions/${id}`, boss)).json<{ updatedAt: string }>()
    .updatedAt;
  return call('POST', `/api/functions/${id}/decide`, boss, { decision: 'permit', updatedAt });
};
const updatedAt = async (id = fid) =>
  (await call('GET', `/api/functions/${id}`, boss)).json<{ updatedAt: string }>().updatedAt;
/** Completes or corrects a function from the copy now on the server, or from the one given. */
const close = async (
  people: object[],
  actualPax: number | null = 18,
  cookie = boss,
  id = fid,
  seen?: string,
) =>
  call('POST', `/api/functions/${id}/close`, cookie, {
    actualPax,
    people,
    updatedAt: seen ?? (await updatedAt(id)),
  });
interface Log {
  enabled: boolean;
  hours: number;
  entries: { nature: string; duty: string; hours: number; guests: number; confirmedBy: string }[];
}
const log = async (cookie: string, userId?: string) =>
  call('GET', `/api/functions/log${userId ? `?userId=${userId}` : ''}`, cookie);
const inbox = (person: Person) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('notifications')
      .select('title')
      .where('user_id', '=', person.id)
      .where('title', '=', 'Your work on a banquet order is confirmed')
      .execute(),
  );
const period = `from=${day()}&to=${day()}`;
const isPdf = (r: { statusCode: number; rawPayload: Buffer }) =>
  r.statusCode === 200 && r.rawPayload.subarray(0, 5).toString() === '%PDF-';

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  let outsider: Person;
  let stores: Person;
  let foreign: Person;
  [principal, cook, one, two, outsider, prof, stores, foreign] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'chef'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(a, 'professor'),
    newPerson(a, 'stores_manager'),
    newPerson(b, 'principal'),
  ]);
  [boss, chef, teacher, keeper, foreignBoss] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, cook),
    strongSession(app, a, prof),
    strongSession(app, a, stores),
    strongSession(app, b, foreign),
  ]);
  [first, second, stranger] = await Promise.all([
    signIn(app, a, one).then((s) => s.cookie),
    signIn(app, a, two).then((s) => s.cookie),
    signIn(app, a, outsider).then((s) => s.cookie),
  ]);
  await call('PUT', '/api/settings/functions', boss, { enabled: true });
  await call('PUT', '/api/settings/functions', foreignBoss, { enabled: true }, b);
  for (const d of (await call('GET', '/api/functions/duties', boss)).json<
    { id: string; name: string }[]
  >())
    duty[d.name] = d.id;
  fid = await make();
  for (const [person, as] of [
    [cook, 'Chef'],
    [one, 'Service'],
    [two, 'Kitchen'],
  ] as const)
    await call('PUT', `/api/functions/${fid}/team/${person.id}`, boss, { dutyId: duty[as] });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('Phase 23d and 23e: what a banquet order leaves behind', () => {
  it('is completed only once permitted and held, with every person said one by one', async () => {
    const all = [
      { userId: cook.id, outcome: 'worked', hours: 3 },
      { userId: one.id, outcome: 'worked' },
      { userId: two.id, outcome: 'absent' },
    ];
    // Not permitted yet.
    expect((await close(all)).statusCode).toBe(409);
    await permit(fid);
    // A function still to come is not completed.
    const later = await make({ heldOn: day(3) });
    await permit(later);
    const early = await close([], null, boss, later);
    expect(early.statusCode).toBe(409);
    expect(early.json<{ message: string }>().message).toContain('has not been held yet');
    // A change to what was permitted waits for the principal: not completed until it is decided.
    const changed = await make();
    await permit(changed);
    const at = (await call('GET', `/api/functions/${changed}`, boss)).json<{ updatedAt: string }>();
    await call('PUT', `/api/functions/${changed}`, boss, {
      ...lunch,
      pricePaise: 40_000,
      updatedAt: at.updatedAt,
    });
    const waiting = await close([], null, boss, changed);
    expect(waiting.statusCode).toBe(409);
    expect(waiting.json<{ message: string }>().message).toContain('waits for the principal');
    await call('POST', `/api/functions/${changed}/cancel`, boss, { reason: 'Only for this test' });
    // No one has worked because nobody said otherwise: each person is said.
    const partly = await close([all[0] ?? {}]);
    expect(partly.statusCode).toBe(400);
    expect(partly.json<{ message: string }>().message).toContain('2 are left');
    expect((await close([...all, { userId: principal.id, outcome: 'worked' }])).statusCode).toBe(
      400,
    );
    expect((await close(all, 18, chef)).statusCode).toBe(403);
    expect((await close(all, 18, foreignBoss)).statusCode).toBe(401);

    expect((await close(all)).json()).toEqual({ status: 'completed' });
    const page = (await call('GET', `/api/functions/${fid}`, boss)).json<{
      status: string;
      team: { userId: string; outcome: string; hours: number | null }[];
      history: { to: string }[];
    }>();
    expect(page.status).toBe('completed');
    expect(page.history.at(-1)?.to).toBe('completed');
    expect(Object.fromEntries(page.team.map((m) => [m.userId, [m.outcome, m.hours]]))).toEqual({
      [cook.id]: ['worked', 3],
      // Left out, the function's own length: 12:30 to 14:00.
      [one.id]: ['worked', 1.5],
      [two.id]: ['absent', null],
    });
    // Told that it is in their record: those who worked, not the one who did not come.
    expect(await inbox(one)).toHaveLength(1);
    expect(await inbox(two)).toHaveLength(0);
    // A completed function's plan and team stay as they are.
    expect(
      (await call('PUT', `/api/functions/${fid}/team/${two.id}`, boss, { dutyId: duty.Service }))
        .statusCode,
    ).toBe(409);
  });

  it('is corrected by saying it again, and tells only whoever is newly confirmed', async () => {
    // A page read before someone else's correction corrects nothing (audit A44).
    const stale = await updatedAt();
    expect(
      (
        await close([
          { userId: cook.id, outcome: 'worked', hours: 3 },
          { userId: one.id, outcome: 'worked' },
          { userId: two.id, outcome: 'absent' },
        ])
      ).statusCode,
    ).toBe(200);
    const late = await close(
      [
        { userId: cook.id, outcome: 'worked', hours: 3 },
        { userId: one.id, outcome: 'absent' },
        { userId: two.id, outcome: 'worked' },
      ],
      18,
      boss,
      fid,
      stale,
    );
    expect(late.statusCode).toBe(409);
    expect(late.json<{ error: string }>().error).toBe('stale');
    expect(await inbox(two)).toHaveLength(0);
    expect(
      (
        await close([
          { userId: cook.id, outcome: 'worked', hours: 3 },
          { userId: one.id, outcome: 'worked' },
          { userId: two.id, outcome: 'worked', hours: 1 },
        ])
      ).json(),
    ).toEqual({ status: 'completed' });
    expect(await inbox(one)).toHaveLength(1);
    expect(await inbox(two)).toHaveLength(1);
  });

  it('corrects a completed banquet order’s team: someone left off is added with what they did, someone put on by mistake taken off (audit A43)', async () => {
    const past = await make({ heldOn: day(-2) });
    const [worker, forgotten, mistaken] = await Promise.all([
      newPerson(a, 'student'),
      newPerson(a, 'student'),
      newPerson(a, 'student'),
    ]);
    const put = (id: string, body: object, cookie = boss) =>
      call('PUT', `/api/functions/${past}/team/${id}`, cookie, body);
    await put(worker.id, { dutyId: duty.Kitchen });
    await put(mistaken.id, { dutyId: duty.Service });
    // What someone did is said at completion, not when they are put on.
    expect((await put(one.id, { dutyId: duty.Service, outcome: 'worked' })).statusCode).toBe(400);
    await permit(past);
    await close(
      [
        { userId: worker.id, outcome: 'worked' },
        { userId: mistaken.id, outcome: 'absent' },
      ],
      12,
      boss,
      past,
    );
    const seen = await updatedAt(past);

    // Added to a completed function only with what they did, and only by someone who plans.
    expect((await put(forgotten.id, { dutyId: duty.Service })).statusCode).toBe(400);
    expect(
      (await put(forgotten.id, { dutyId: duty.Service, outcome: 'worked' }, chef)).statusCode,
    ).toBe(403);
    expect(
      (await put(forgotten.id, { dutyId: duty.Service, outcome: 'worked', hours: 2 })).statusCode,
    ).toBe(200);
    expect(
      (await call('DELETE', `/api/functions/${past}/team/${mistaken.id}`, boss)).statusCode,
    ).toBe(200);
    const page = (await call('GET', `/api/functions/${past}`, boss)).json<{
      status: string;
      team: { userId: string; outcome: string; hours: number | null }[];
      updates: { body: string }[];
    }>();
    expect(page.status).toBe('completed');
    expect(Object.fromEntries(page.team.map((m) => [m.userId, [m.outcome, m.hours]]))).toEqual({
      [worker.id]: ['worked', 1.5],
      [forgotten.id]: ['worked', 2],
    });
    expect(page.updates.slice(-2).map((u) => u.body)).toEqual([
      'Corrected: 1 put on.',
      'Corrected: 1 taken off.',
    ]);
    // Each is told, and the record of the one added has it.
    expect(await inbox(forgotten)).toHaveLength(1);
    const off = await runWithTenant(a.id, () =>
      db
        .selectFrom('notifications')
        .select('title')
        .where('user_id', '=', mistaken.id)
        .orderBy('id', 'desc')
        .executeTakeFirst(),
    );
    expect(off?.title).toBe('You are taken off a banquet order');
    expect((await log(boss, forgotten.id)).json<Log>().entries).toHaveLength(1);
    // Audited as a correction.
    const audited = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'before'])
        .where('entity_id', '=', past)
        .where('action', '=', 'function.team_corrected')
        .orderBy('at')
        .execute(),
    );
    expect(audited).toHaveLength(2);
    // What the correction took off someone's record is kept there.
    expect(audited[1]?.before).toMatchObject({ dutyId: duty.Service, outcome: 'absent' });
    // A completion from a page read before the correction is refused (audit A44).
    expect(
      (await close([{ userId: worker.id, outcome: 'worked' }], 12, boss, past, seen)).statusCode,
    ).toBe(409);
    // A cancelled function's team still stays as it is.
    const off2 = await make({ heldOn: day(-2) });
    await call('POST', `/api/functions/${off2}/cancel`, boss, { reason: 'Only for this test' });
    expect(
      (
        await call('PUT', `/api/functions/${off2}/team/${forgotten.id}`, boss, {
          dutyId: duty.Service,
          outcome: 'worked',
        })
      ).statusCode,
    ).toBe(409);
  });

  it('never touches attendance', async () => {
    expect(
      await runWithTenant(a.id, () => db.selectFrom('attendance_entries').select('id').execute()),
    ).toEqual([]);
  });

  it('gives each person their own record of banquet orders, and staff the record of those they may see', async () => {
    const mine = (await log(first)).json<Log>();
    expect(mine).toMatchObject({ enabled: true, hours: 1.5 });
    expect(mine.entries).toEqual([
      expect.objectContaining({
        nature: 'Lunch',
        duty: 'Service',
        hours: 1.5,
        guests: 18,
        confirmedBy: 'Synthetic Person',
      }),
    ]);
    // Nothing of the customer is in a person's record.
    expect(JSON.stringify(mine)).not.toContain('Synthetic Traders');
    expect((await log(second)).json<Log>()).toMatchObject({ hours: 1 });
    expect((await log(stranger)).json<Log>().entries).toEqual([]);
    // Another student's record is not a student's to read; nor a professor's who does not teach them.
    expect((await log(first, two.id)).statusCode).toBe(404);
    expect((await log(teacher, two.id)).statusCode).toBe(404);
    // A chef reads their own, never a student's.
    expect((await log(chef)).json<Log>().hours).toBe(3);
    expect((await log(chef, one.id)).statusCode).toBe(404);
    // A professor of the student's batch reads it, as they read the student's sheet.
    const programmeId = (
      await call('POST', '/api/academic/programmes', boss, {
        name: 'Banquet order test programme',
        code: 'FTP',
        durationSemesters: 6,
      })
    ).json<{ id: string }>().id;
    const batchId = (
      await call('POST', '/api/academic/batches', boss, {
        programmeId,
        name: 'Banquet order test batch',
        startYear: 2026,
        courseEndsOn: '2029-05-31',
      })
    ).json<{ id: string }>().id;
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values([
          { batch_id: batchId, user_id: two.id, member_kind: 'student', joined_on: day(-30) },
          { batch_id: batchId, user_id: prof.id, member_kind: 'faculty', joined_on: day(-30) },
        ])
        .execute(),
    );
    expect((await log(teacher, two.id)).json<Log>().entries).toHaveLength(1);
    expect((await log(teacher, one.id)).statusCode).toBe(404);
    // A person who is no one in the college is no one for the principal either.
    expect((await log(boss, '0198a2b0-0000-7000-8000-000000000009')).statusCode).toBe(404);
    expect(
      (
        await call(
          'GET',
          '/api/functions/log/paper?userId=0198a2b0-0000-7000-8000-000000000009',
          boss,
        )
      ).statusCode,
    ).toBe(404);
    // The principal, and whoever plans, read anyone's.
    expect((await log(boss, two.id)).json<Log>().entries).toHaveLength(1);
    expect((await log(boss, cook.id)).json<Log>().hours).toBe(3);
    // On paper: their own for anyone, another's only for those who may read it.
    expect(isPdf(await call('GET', '/api/functions/log/paper', first))).toBe(true);
    expect(isPdf(await call('GET', `/api/functions/log/paper?userId=${one.id}`, boss))).toBe(true);
    expect((await call('GET', `/api/functions/log/paper?userId=${two.id}`, first)).statusCode).toBe(
      404,
    );
  });

  it('counts every banquet order in a long record, and says when only the latest are listed (audit A70)', async () => {
    const veteran = await newPerson(a, 'chef');
    await runWithTenant(a.id, async () => {
      const made = await db
        .insertInto('functions')
        .values(
          Array.from({ length: 501 }, (_, i) => ({
            number_year: 2020,
            number_seq: i + 1,
            nature: 'Dinner',
            status: 'completed',
            held_on: `2020-${String((i % 12) + 1).padStart(2, '0')}-01`,
            in_charge_id: principal.id,
            created_by: principal.id,
          })),
        )
        .returning('id')
        .execute();
      await db
        .insertInto('function_assignments')
        .values(
          made.map((f) => ({
            function_id: f.id,
            user_id: veteran.id,
            duty_id: duty.Chef ?? '',
            added_by: principal.id,
            outcome: 'worked',
            hours: '2',
            confirmed_by: principal.id,
            confirmed_at: new Date(),
          })),
        )
        .execute();
    });
    const long = (await log(boss, veteran.id)).json<Log & { count: number; capped: boolean }>();
    expect(long).toMatchObject({ count: 501, hours: 1002, capped: true });
    expect(long.entries).toHaveLength(500);
    expect((await log(boss, one.id)).json()).toMatchObject({ count: 1, capped: false });
    expect(isPdf(await call('GET', `/api/functions/log/paper?userId=${veteran.id}`, boss))).toBe(
      true,
    );
  });

  it('keeps the register of a period, on screen and on paper, for those who plan only', async () => {
    const rows = (await call('GET', `/api/functions/register?${period}`, boss)).json<{
      rows: {
        id: string;
        status: string;
        actualPax: number;
        people: number;
        worked: number;
        version: number | null;
      }[];
    }>().rows;
    expect(rows.find((r) => r.id === fid)).toMatchObject({
      status: 'completed',
      actualPax: 18,
      people: 3,
      worked: 3,
      version: null,
    });
    // A function issued and signed shows its versions in the register.
    // Held yesterday, so it is no function to come for the stores below.
    const issued = await make({ heldOn: day(-1) });
    await permit(issued);
    await call('POST', `/api/functions/${issued}/issue`, boss);
    await call('PUT', `/api/functions/${issued}`, boss, {
      ...lunch,
      heldOn: day(-1),
      menu: ['Jeera rice', 'Dal tadka'],
      updatedAt: (await call('GET', `/api/functions/${issued}`, boss)).json<{ updatedAt: string }>()
        .updatedAt,
    });
    await call('POST', `/api/functions/${issued}/issue`, boss);
    await call('POST', `/api/functions/${issued}/versions/1/signed`, boss, { signed: true });
    const again = (
      await call('GET', `/api/functions/register?from=${day(-1)}&to=${day()}`, boss)
    ).json<{
      rows: { id: string; version: number | null; signedVersion: number | null }[];
    }>().rows;
    expect(again.find((r) => r.id === issued)).toMatchObject({ version: 2, signedVersion: 1 });
    expect(isPdf(await call('GET', `/api/functions/register/paper?${period}`, boss))).toBe(true);
    for (const cookie of [chef, first, teacher]) {
      expect((await call('GET', `/api/functions/register?${period}`, cookie)).statusCode).toBe(404);
      expect(
        (await call('GET', `/api/functions/register/paper?${period}`, cookie)).statusCode,
      ).toBe(404);
      expect((await call('GET', `/api/functions/contributions?${period}`, cookie)).statusCode).toBe(
        404,
      );
    }
    expect(
      (await call('GET', `/api/functions/register?from=${day(2)}&to=${day()}`, boss)).statusCode,
    ).toBe(400);
    // The other college's register is its own.
    expect(
      (await call('GET', `/api/functions/register?${period}`, foreignBoss, undefined, b)).json(),
    ).toEqual({ rows: [] });
  });

  it('reports who did what over a period: staff first, hours, duties, and who was in charge', async () => {
    const people = (await call('GET', `/api/functions/contributions?${period}`, boss)).json<{
      people: {
        userId: string;
        student: boolean;
        worked: number;
        hours: number;
        absent: number;
        duties: { duty: string; count: number }[];
        inChargeOf: number;
      }[];
    }>().people;
    const of = (id: string) => people.find((p) => p.userId === id);
    expect(of(cook.id)).toMatchObject({
      student: false,
      worked: 1,
      hours: 3,
      duties: [{ duty: 'Chef', count: 1 }],
    });
    expect(of(principal.id)).toMatchObject({ student: false, worked: 0, inChargeOf: 1 });
    expect(of(one.id)).toMatchObject({ student: true, worked: 1, hours: 1.5, absent: 0 });
    expect(of(two.id)).toMatchObject({ worked: 1, hours: 1 });
    expect(people.map((p) => p.student)).toEqual([false, false, true, true]);
    // Only completed functions count: the principal was in charge of one of today's four.
    expect(isPdf(await call('GET', `/api/functions/contributions/paper?${period}`, boss))).toBe(
      true,
    );
    // A period with nothing in it.
    expect(
      (
        await call('GET', '/api/functions/contributions?from=2030-01-01&to=2030-01-31', boss)
      ).json(),
    ).toEqual({ people: [] });
  });

  it('shows the stores the permitted banquet orders to come and what they need, never the customer', async () => {
    const coming = (cookie: string) => call('GET', '/api/stores/functions', cookie);
    // The stores are off: nothing.
    expect((await coming(boss)).json()).toEqual({ functions: [], capped: false });
    await call('PUT', '/api/settings/stores', boss, { enabled: true });
    const seen = await coming(keeper);
    expect(seen.statusCode).toBe(200);
    // The function three days on, permitted in the first test, and the ones held in the last
    // week, so what came back from them can be taken in (Phase 24); never one not permitted.
    const { functions: list, capped } = seen.json<{
      functions: { on: string; held: boolean }[];
      capped: boolean;
    }>();
    expect(capped).toBe(false);
    expect(list).toContainEqual(
      expect.objectContaining({
        on: day(3),
        nature: 'Lunch',
        pax: 20,
        menu: ['Jeera rice'],
        held: false,
      }),
    );
    expect(list.every((f) => f.on >= day(-7) && f.on <= day(13))).toBe(true);
    for (const secret of ['Synthetic Traders', '9876543210', 'pricePaise', '35000'])
      expect(seen.body).not.toContain(secret);
    expect((await coming(first)).statusCode).toBe(403);
  });

  it('keeps the duty a person worked under when the duty is renamed afterwards (audit A65)', async () => {
    const steward = (
      await call('POST', '/api/functions/duties', boss, { name: `Steward ${Date.now()}` })
    ).json<{ id: string }>().id;
    const [worker, forgotten] = await Promise.all([
      newPerson(a, 'student'),
      newPerson(a, 'student'),
    ]);
    const past = await make({ heldOn: day(-5) });
    await call('PUT', `/api/functions/${past}/team/${worker.id}`, boss, { dutyId: steward });
    await permit(past);
    expect(
      (await close([{ userId: worker.id, outcome: 'worked' }], 12, boss, past)).statusCode,
    ).toBe(200);
    // Put on afterwards as a correction: kept the same way.
    await call('PUT', `/api/functions/${past}/team/${forgotten.id}`, boss, {
      dutyId: steward,
      outcome: 'worked',
    });
    const was = (await call('GET', `/api/functions/${past}`, boss))
      .json<{ team: { duty: string }[] }>()
      .team.map((m) => m.duty);
    await call('PATCH', `/api/functions/duties/${steward}`, boss, {
      name: `Bar captain ${Date.now()}`,
    });

    for (const person of [worker, forgotten])
      expect((await log(boss, person.id)).json<Log>().entries.map((e) => e.duty)).toEqual([was[0]]);
    const team = (await call('GET', `/api/functions/${past}`, boss)).json<{
      team: { duty: string }[];
    }>().team;
    expect(team.map((m) => m.duty)).toEqual(was);
    const report = (
      await call('GET', `/api/functions/contributions?from=${day(-5)}&to=${day(-5)}`, boss)
    ).json<{ people: { userId: string; duties: { duty: string }[] }[] }>().people;
    expect(report.find((p) => p.userId === worker.id)?.duties.map((d) => d.duty)).toEqual([was[0]]);
  });

  it('answers with nothing while the college does not use Banquet orders', async () => {
    await call('PUT', '/api/settings/functions', boss, { enabled: false });
    expect((await log(first)).json()).toEqual({
      enabled: false,
      count: 0,
      hours: 0,
      capped: false,
      entries: [],
    });
    expect((await call('GET', `/api/functions/register?${period}`, boss)).statusCode).toBe(404);
    expect((await call('GET', '/api/stores/functions', keeper)).json()).toEqual({
      functions: [],
      capped: false,
    });
    expect((await call('GET', '/api/functions/log/paper', first)).statusCode).toBe(404);
  });
});
