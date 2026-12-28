// Phase 23a, Functions: a professor the principal allows plans a function (the paper prospectus),
// the principal permits, refuses or withdraws, and a change to what was permitted goes back to
// the principal (Kishan, 24 Dec 2026), through the API.
import { runWithTenant, sql } from '@praxis/db';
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
let prof: Person;
let cook: Person;
let boss: string;
let professor: string;
let other: string;
let chef: string;
let pupil: string;
let foreignBoss: string;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';
const call = (method: Method, url: string, cookie: string, payload?: object, college = a) =>
  app.inject(college.host, { method, url, cookie, ...(payload ? { payload } : {}) });

const findCustomer = (q: string, cookie = professor, college = a) =>
  call('POST', '/api/functions/customers', cookie, { q }, college);

const blank = {
  nature: 'Meeting',
  partyName: null,
  billTo: null,
  bookedBy: null,
  partyMobile: null,
  idCopyCollected: false,
  paymentMode: null,
  pricePaise: null,
  heldOn: null,
  startTime: null,
  endTime: null,
  bookedOn: null,
  labId: null,
  venue: null,
  seating: null,
  paxMin: null,
  paxMax: null,
  service: null,
  vips: null,
  specialArrangements: null,
  entranceExit: null,
  visitorBook: null,
  flowers: null,
  otherArrangements: null,
  note: null,
  menu: [] as string[],
};
const lunch = {
  ...blank,
  partyName: 'Synthetic Traders',
  billTo: 'Synthetic Traders, 4 Test Road',
  partyMobile: '98765 43210',
  heldOn: '2031-05-23',
  startTime: '12:30',
  endTime: '14:00',
  venue: 'Basic Training Restaurant',
  seating: 'Buffet',
  paxMin: 15,
  paxMax: 20,
  pricePaise: 35_000,
  service: 'Buffet',
  menu: ['Lemon coriander soup', 'Veg Hyderabadi', 'Jeera rice', 'Carrot halwa'],
};

interface View {
  id: string;
  number: string;
  status: string;
  partyMobile: string | null;
  heldOn: string | null;
  menu: string[];
  note: string | null;
  permitted: { heldOn: string | null } | null;
  changed: string[];
  changeWaiting: boolean;
  missing: string[];
  labClashAccepted: boolean;
  idCopyCollected: boolean;
  updatedAt: string;
  history: { from: string | null; to: string; reason: string | null }[];
  may: { edit: boolean; send: boolean; decide: boolean; withdraw: boolean; cancel: boolean };
}
const read = async (id: string, cookie = boss) =>
  (await call('GET', `/api/functions/${id}`, cookie)).json<View>();
const make = async (body: object = lunch, cookie = professor) =>
  (await call('POST', '/api/functions', cookie, body)).json<{ id: string }>().id;
/** Saves the lunch's form with these fields changed, from the copy now on the server. */
const save = async (id: string, changes: object, cookie = professor) => {
  const now = await read(id, cookie);
  return call('PUT', `/api/functions/${id}`, cookie, {
    ...lunch,
    ...changes,
    updatedAt: now.updatedAt,
  });
};
const step = (id: string, what: string, cookie: string, payload?: object) =>
  call('POST', `/api/functions/${id}/${what}`, cookie, payload);
/** The principal permits the copy they have just read. */
const permit = async (id: string, cookie = boss) =>
  step(id, 'decide', cookie, { decision: 'permit', updatedAt: (await read(id)).updatedAt });
const inbox = (person: Person, type: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('notifications')
      .select(['title', 'body'])
      .where('user_id', '=', person.id)
      .where('type', '=', type)
      .orderBy('id')
      .execute(),
  );

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  let second: Person;
  let student: Person;
  let foreign: Person;
  [principal, prof, second, cook, student, foreign] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'professor'),
    newPerson(a, 'chef'),
    newPerson(a, 'student'),
    newPerson(b, 'principal'),
  ]);
  [boss, professor, other, chef, foreignBoss] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
    strongSession(app, a, second),
    strongSession(app, a, cook),
    strongSession(app, b, foreign),
  ]);
  pupil = (await signIn(app, a, student)).cookie;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('Phase 23a: banquet orders', () => {
  it('is off until the principal turns it on', async () => {
    expect((await call('GET', '/api/functions', boss)).json()).toEqual({
      enabled: false,
      mayPlan: true,
      show: false,
      functions: [],
      capped: false,
    });
    expect((await call('POST', '/api/functions', boss, lunch)).statusCode).toBe(404);
    for (const cookie of [professor, chef, pupil])
      expect(
        (await call('PUT', '/api/settings/functions', cookie, { enabled: true })).statusCode,
      ).toBe(403);
    expect((await call('PUT', '/api/settings/functions', boss, { enabled: true })).json()).toEqual({
      enabled: true,
    });
    await call('PUT', '/api/settings/functions', foreignBoss, { enabled: true }, b);
  });

  it('lets only a professor the principal allows plan banquet orders; a chef reads, a student never', async () => {
    // From Phase 23b a student and a professor read the functions they are put on: none here.
    for (const cookie of [pupil, professor])
      expect((await call('GET', '/api/functions', cookie)).json()).toEqual({
        enabled: true,
        mayPlan: false,
        show: false,
        functions: [],
        capped: false,
      });
    expect((await call('POST', '/api/functions', professor, lunch)).statusCode).toBe(403);
    // A chef signs in as staff and sees the functions they are put on: none before the team.
    const seen = await call('GET', '/api/functions', chef);
    expect(seen.json()).toEqual({
      enabled: true,
      mayPlan: false,
      show: false,
      functions: [],
      capped: false,
    });
    expect((await call('POST', '/api/functions', chef, lunch)).statusCode).toBe(403);
    for (const url of ['/api/people', '/api/sessions', '/api/records/mine'])
      expect((await call('GET', url, chef)).statusCode).toBe(403);

    for (const permission of ['functions.read', 'functions.manage'])
      expect(
        (await call('POST', `/api/people/${prof.id}/grants`, boss, { permission, effect: 'allow' }))
          .statusCode,
      ).toBeLessThan(300);
    // A grant counts from the person's next request.
    expect((await call('GET', '/api/functions', professor)).json()).toMatchObject({
      enabled: true,
      mayPlan: true,
    });
    // Who may be put in charge: the principal and the professor allowed, in one list.
    const planners = (await call('GET', '/api/functions/planners', professor)).json<
      { id: string }[]
    >();
    expect(planners.map((p) => p.id).toSorted()).toEqual([principal.id, prof.id].toSorted());
    // Planning is not permitting.
    const id = await make(blank);
    expect((await step(id, 'decide', professor, { decision: 'permit' })).statusCode).toBe(403);
    expect((await call('GET', `/api/functions/${id}`, chef)).statusCode).toBe(404);
    expect((await call('GET', `/api/functions/${id}`, other)).statusCode).toBe(404);
    // Only someone who may plan is put in charge.
    expect(
      (await call('POST', '/api/functions', professor, { ...blank, inChargeId: principal.id }))
        .statusCode,
    ).toBe(200);
    expect(
      (await call('POST', '/api/functions', professor, { ...blank, inChargeId: cook.id }))
        .statusCode,
    ).toBe(400);
  });

  it('never puts a chef in a batch', async () => {
    const added = await call('POST', '/api/people', boss, {
      name: 'Synthetic Chef',
      email: 'chef.batch@example.com',
      role: 'chef',
      batchId: '0198a2b0-0000-7000-8000-000000000001',
    });
    expect(added.statusCode).toBe(400);
    expect(JSON.stringify(added.json())).toContain('A chef is not in a batch');
  });

  it('numbers each banquet order in turn, with the college’s prefix, and keeps colleges apart', async () => {
    const first = await read(await make());
    const second = await read(await make());
    const [year, n1] = first.number.split('/');
    expect(second.number).toBe(`${year}/${String(Number(n1) + 1).padStart(3, '0')}`);
    // The prefix is the principal's, set inside Functions.
    expect(
      (await call('PUT', '/api/functions/setup', professor, { numberPrefix: 'TEST' })).statusCode,
    ).toBe(403);
    await call('PUT', '/api/functions/setup', boss, { numberPrefix: 'TESTCOL/' });
    // A number once given is the one on its papers: a new prefix is for the functions after it
    // (audit A40).
    expect((await read(first.id)).number).toBe(first.number);
    const third = await read(await make());
    expect(third.number).toBe(`TESTCOL/${year}/${String(Number(n1) + 2).padStart(3, '0')}`);
    await call('PUT', '/api/functions/setup', boss, { numberPrefix: '' });
    expect((await read(third.id)).number).toMatch(/^TESTCOL\//);
    // The mobile is kept in digits; the other college sees nothing of it.
    expect(first.partyMobile).toBe('9876543210');
    expect(
      (await call('GET', `/api/functions/${first.id}`, foreignBoss, undefined, b)).statusCode,
    ).toBe(404);
    expect(
      (await call('GET', '/api/functions', foreignBoss, undefined, b)).json<{
        functions: object[];
      }>().functions,
    ).toEqual([]);
    expect(
      (
        await call(
          'POST',
          `/api/functions/${first.id}/cancel`,
          foreignBoss,
          { reason: 'Not ours' },
          b,
        )
      ).statusCode,
    ).toBe(404);
  });

  it('goes to the principal only when complete, and is permitted or refused with everyone told', async () => {
    const id = await make(blank);
    const early = await step(id, 'send', professor);
    expect(early.statusCode).toBe(400);
    expect(early.json<{ message: string }>().message).toContain('the name of the booking party');
    expect((await read(id)).missing).toHaveLength(5);

    const before = (await inbox(principal, 'function_awaiting')).length;
    expect((await save(id, {})).statusCode).toBe(200);
    expect((await step(id, 'send', professor)).json()).toEqual({ status: 'awaiting' });
    const told = await inbox(principal, 'function_awaiting');
    expect(told).toHaveLength(before + 1);
    // An inbox entry names the function, never the customer.
    expect(JSON.stringify(told)).not.toContain('Synthetic Traders');
    expect((await step(id, 'send', professor)).statusCode).toBe(409);

    // A refusal needs its reason, and the planner hears it.
    expect((await step(id, 'decide', boss, { decision: 'refuse' })).statusCode).toBe(400);
    expect(
      (await step(id, 'decide', boss, { decision: 'refuse', reason: 'The hall is taken.' })).json(),
    ).toEqual({ status: 'refused' });
    expect((await inbox(prof, 'function_decided')).at(-1)?.body).not.toContain(
      'The hall is taken.',
    );
    expect((await read(id, professor)).history.at(-1)?.reason).toBe('The hall is taken.');
    expect((await read(id, professor)).may).toMatchObject({ send: true, decide: false });

    await step(id, 'send', professor);
    expect((await permit(id)).json()).toEqual({
      status: 'permitted',
    });
    const now = await read(id);
    expect(now.permitted).toMatchObject({ heldOn: '2031-05-23' });
    expect(now.history.map((h) => h.to)).toEqual([
      'draft',
      'awaiting',
      'refused',
      'awaiting',
      'permitted',
    ]);
    expect((await permit(id)).statusCode).toBe(409);
  });

  it('sends a change to what was permitted back to the principal, and nothing else', async () => {
    const id = await make();
    await step(id, 'send', professor);
    await permit(id);

    // The menu, the note and fewer guests are the planner's own.
    expect(
      (await save(id, { menu: ['Dal tadka', 'Chapati'], note: 'Less oil', paxMax: 18 })).json(),
    ).toEqual({ status: 'permitted' });
    expect((await read(id)).menu).toEqual(['Dal tadka', 'Chapati']);

    // The date is the principal's: the earlier permission is kept while the change waits.
    const before = (await inbox(principal, 'function_awaiting')).length;
    expect((await save(id, { heldOn: '2031-05-24' })).json()).toEqual({ status: 'awaiting' });
    const waiting = await read(id);
    expect(waiting).toMatchObject({ changeWaiting: true, changed: ['date'] });
    expect(waiting.permitted).toMatchObject({ heldOn: '2031-05-23' });
    expect((await inbox(principal, 'function_awaiting')).at(-1)?.body).toContain('date');
    expect(await inbox(principal, 'function_awaiting')).toHaveLength(before + 1);

    // Put back as permitted, the permission stands again.
    expect((await save(id, { heldOn: '2031-05-23' })).json()).toEqual({ status: 'permitted' });
    // More guests than permitted, a new price and a new venue each go back.
    expect((await save(id, { paxMax: 40 })).json()).toEqual({ status: 'awaiting' });
    expect((await save(id, { paxMax: 40, pricePaise: 40_000, venue: 'Lawn' })).json()).toEqual({
      status: 'awaiting',
    });
    expect((await read(id)).changed).toEqual(['venue', 'price', 'guests']);
    // The principal permits the new terms: they are what is permitted now.
    await permit(id);
    expect(await read(id)).toMatchObject({
      status: 'permitted',
      changed: [],
      changeWaiting: false,
    });
  });

  it('sends a new booking party or no guest limit back, and tells the principal of new booking details (audit A42)', async () => {
    const id = await make();
    await step(id, 'send', professor);
    await permit(id);
    expect((await save(id, { partyName: 'Other Synthetic Party' })).json()).toEqual({
      status: 'awaiting',
    });
    expect((await read(id)).changed).toEqual(['booking party']);
    expect((await save(id, { paxMax: null })).json()).toEqual({ status: 'awaiting' });
    expect((await read(id)).changed).toEqual(['guests']);
    expect((await save(id, {})).json()).toEqual({ status: 'permitted' });

    // Who is billed, the mobile, the payment and who is in charge keep the permission; the
    // principal is told which changed, never what they now say.
    const before = (await inbox(principal, 'function_changed')).length;
    expect(
      (
        await save(id, {
          billTo: 'Synthetic Bill, 9 Test Lane',
          partyMobile: '9000000001',
          paymentMode: 'Cheque',
          inChargeId: principal.id,
        })
      ).json(),
    ).toEqual({ status: 'permitted' });
    const told = await inbox(principal, 'function_changed');
    expect(told).toHaveLength(before + 1);
    expect(told.at(-1)).toMatchObject({
      title: 'A permitted banquet order’s booking details have changed',
    });
    expect(told.at(-1)?.body).toContain(
      'who is billed, the mobile number, the payment mode, who is in charge. The permission stands.',
    );
    expect(JSON.stringify(told)).not.toContain('Synthetic Bill');
    expect(JSON.stringify(told)).not.toContain('Cheque');
    // A save that changes none of them tells no one.
    await save(id, {
      billTo: 'Synthetic Bill, 9 Test Lane',
      partyMobile: '9000000001',
      paymentMode: 'Cheque',
      inChargeId: principal.id,
      note: 'Only a note',
    });
    expect(await inbox(principal, 'function_changed')).toHaveLength(before + 1);
  });

  it('ends a permission when the principal withdraws it, or refuses a change', async () => {
    const id = await make();
    await step(id, 'send', professor);
    expect((await step(id, 'withdraw', boss, { reason: 'Too early' })).statusCode).toBe(409);
    await permit(id);
    expect((await step(id, 'withdraw', professor, { reason: 'No' })).statusCode).toBe(403);
    expect((await step(id, 'withdraw', boss, {})).statusCode).toBe(400);
    expect(
      (
        await step(id, 'withdraw', boss, { reason: 'The university inspection is that day.' })
      ).json(),
    ).toEqual({ status: 'withdrawn' });
    const gone = await read(id, professor);
    // Nothing of the earlier permission is left to work from.
    expect(gone).toMatchObject({ status: 'withdrawn', permitted: null, changeWaiting: false });
    expect(gone.may).toMatchObject({ send: true, withdraw: false });
    expect((await inbox(prof, 'function_decided')).at(-1)).toMatchObject({
      title: 'The permission for your banquet order is withdrawn',
    });

    // Permitted again, changed, and the change refused: the earlier permission ends with it.
    await step(id, 'send', professor);
    await permit(id);
    await save(id, { heldOn: '2031-06-01' });
    await step(id, 'decide', boss, { decision: 'refuse', reason: 'Not on that day.' });
    expect(await read(id)).toMatchObject({ status: 'refused', permitted: null });
  });

  it('never overwrites someone else’s save unseen', async () => {
    const id = await make();
    const mine = await read(id, professor);
    expect((await save(id, { note: 'From the principal' }, boss)).statusCode).toBe(200);
    const late = await call('PUT', `/api/functions/${id}`, professor, {
      ...lunch,
      note: 'Mine',
      updatedAt: mine.updatedAt,
    });
    expect(late.statusCode).toBe(409);
    expect((await read(id)).note).toBe('From the principal');
  });

  it('warns of a lab booked at that time, and books over it only when told', async () => {
    const labId = (await call('POST', '/api/labs', boss, { name: 'Banquet order test lab' })).json<{
      id: string;
    }>().id;
    const inLab = { ...lunch, venue: null, labId, heldOn: '2031-07-01' };
    await make(inLab);
    const clash = await call('POST', '/api/functions', professor, {
      ...inLab,
      startTime: '13:00',
      endTime: '15:00',
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json<{ message: string }>().message).toContain('another banquet order (Meeting)');
    // Back to back is no clash.
    expect(
      (
        await call('POST', '/api/functions', professor, {
          ...inLab,
          startTime: '14:00',
          endTime: '15:00',
        })
      ).statusCode,
    ).toBe(200);
    const over = await make({ ...inLab, startTime: '13:00', endTime: '13:30', bookAnyway: true });
    expect((await read(over)).labClashAccepted).toBe(true);
    // A lab and a place in words are one or the other.
    expect(
      (await call('POST', '/api/functions', professor, { ...inLab, venue: 'Lawn' })).statusCode,
    ).toBe(400);
  });

  it('cancels with a reason, never deletes, and copies a past banquet order without its date', async () => {
    const id = await make({ ...lunch, idCopyCollected: true });
    await step(id, 'send', professor);
    await permit(id);
    expect((await step(id, 'cancel', professor, {})).statusCode).toBe(400);
    expect(
      (await step(id, 'cancel', professor, { reason: 'The customer called it off.' })).json(),
    ).toEqual({ status: 'cancelled' });
    const cancelled = await read(id);
    expect(cancelled).toMatchObject({ status: 'cancelled', permitted: null });
    expect(cancelled.may).toEqual({
      edit: false,
      send: false,
      decide: false,
      withdraw: false,
      cancel: false,
      correct: false,
    });
    expect((await save(id, { note: 'Too late' })).statusCode).toBe(409);
    expect((await inbox(principal, 'function_decided')).at(-1)?.title).toBe(
      'A banquet order is cancelled',
    );
    // The database refuses it too, so its issued versions and updates cannot go with it; only a
    // demo college's refresh removes functions (audit A80).
    await expect(
      runWithTenant(a.id, () => sql`delete from functions where id = ${id}`.execute(db)),
    ).rejects.toThrow(/permission denied/);
    await expect(
      runWithTenant(a.id, () => sql`select clear_demo_functions()`.execute(db)),
    ).rejects.toThrow(/only a demo college/);
    expect(await read(id)).toMatchObject({ status: 'cancelled' });

    const copy = await read(
      (await step(id, 'copy', professor)).json<{ id: string }>().id,
      professor,
    );
    expect(copy).toMatchObject({
      status: 'draft',
      heldOn: null,
      menu: lunch.menu,
      idCopyCollected: false,
      permitted: null,
    });
    expect(copy.number).not.toBe(cancelled.number);

    // A copy of a function in a lab since archived is in no lab: the planner chooses again (audit A67).
    const labId = (await call('POST', '/api/labs', boss, { name: 'Lab archived later' })).json<{
      id: string;
    }>().id;
    const inLab = await make({ ...lunch, venue: null, labId, heldOn: '2031-08-01' });
    const kept = await read((await step(inLab, 'copy', professor)).json<{ id: string }>().id);
    expect(kept).toMatchObject({ labId });
    await call('PATCH', `/api/labs/${labId}`, boss, { status: 'archived' });
    const moved = await read((await step(inLab, 'copy', professor)).json<{ id: string }>().id);
    expect(moved).toMatchObject({ labId: null, venue: null });
    expect(moved.missing).toContain('the venue');
  });

  // Phase 25: a new function starts from an earlier one, for its customer or for another.
  it('copies a banquet order for another customer with nothing of the first', async () => {
    const id = await make({
      ...lunch,
      bookedBy: 'Synthetic Contact',
      paymentMode: 'Cheque',
      vips: 'The Synthetic chairman',
      note: 'Synthetic Traders pays late',
      specialArrangements: 'A cake for the Synthetic chairman',
      otherArrangements: 'Their own banner',
      flowers: 'Marigold at the door',
    });
    const copied = async (body?: object) =>
      read(
        (await call('POST', `/api/functions/${id}/copy`, professor, body)).json<{ id: string }>()
          .id,
        professor,
      );
    const fresh = await copied({ keepCustomer: false });
    expect(fresh).toMatchObject({
      nature: 'Meeting',
      menu: lunch.menu,
      paxMax: 20,
      pricePaise: 35_000,
      seating: 'Buffet',
      flowers: 'Marigold at the door',
      partyName: null,
      billTo: null,
      bookedBy: null,
      partyMobile: null,
      paymentMode: null,
      vips: null,
      note: null,
      specialArrangements: null,
      otherArrangements: null,
    });
    // The same customer, and an app from before there was a choice (it sends no body).
    for (const same of [await copied({ keepCustomer: true }), await copied()])
      expect(same).toMatchObject({
        partyName: 'Synthetic Traders',
        vips: 'The Synthetic chairman',
      });
    expect(
      (await call('POST', `/api/functions/${id}/copy`, chef, { keepCustomer: false })).statusCode,
    ).toBe(403);
  });

  // Phase 25: the next form is quicker, and never with one customer's words for another.
  it('offers the college its own words, and one customer’s text to no other', async () => {
    const t = 'offered in phase 25';
    const flowers = `Jasmine strings, ${t}`;
    await make({
      ...lunch,
      seating: `Horseshoe, ${t}`,
      flowers,
      specialArrangements: `For the bride, ${t}`,
    });
    interface Offers {
      seating: string[];
      flowers: string[];
      specialArrangements: string[];
    }
    const offers = async (cookie = professor, college = a) =>
      (await call('GET', '/api/functions/suggestions', cookie, undefined, college)).json<Offers>();
    const once = await offers();
    expect(once.seating).toContain(`Horseshoe, ${t}`);
    // One customer had it: it may be about them. The same customer again changes nothing.
    await make({ ...lunch, partyName: ' synthetic  traders ', flowers });
    expect((await offers()).flowers).not.toContain(flowers);
    await make({ ...lunch, partyName: 'Synthetic Bakers', flowers: ` ${flowers.toUpperCase()} ` });
    const twice = await offers();
    // One spelling of it, the latest.
    expect(twice.flowers.filter((x) => x.toLowerCase() === flowers.toLowerCase())).toEqual([
      flowers.toUpperCase(),
    ]);
    expect(twice.specialArrangements).not.toContain(`For the bride, ${t}`);
    // Those who plan only, and each college its own.
    for (const cookie of [chef, pupil])
      expect((await call('GET', '/api/functions/suggestions', cookie)).statusCode).toBe(403);
    expect(JSON.stringify(await offers(foreignBoss, b))).not.toContain(t);
  });

  it('finds a customer who came before, for those who plan only', async () => {
    const party = 'Synthetic Mills 100%';
    await make({ ...lunch, partyName: party, billTo: 'The old address', nature: 'Tea' });
    await make({ ...lunch, partyName: ` ${party.toUpperCase()}`, billTo: 'The new address' });
    // Once, as their latest function had them; a percent sign is only a percent sign.
    expect((await findCustomer('mills 100%')).json()).toEqual([
      {
        partyName: party.toUpperCase(),
        billTo: 'The new address',
        bookedBy: null,
        partyMobile: '9876543210',
        paymentMode: null,
        nature: 'Meeting',
        heldOn: '2031-05-23',
      },
    ]);
    expect((await findCustomer('%%')).json()).toEqual([]);
    expect((await findCustomer('m')).statusCode).toBe(400);
    for (const cookie of [chef, pupil])
      expect((await findCustomer('mills', cookie)).statusCode).toBe(403);
    expect((await findCustomer('mills', foreignBoss, b)).body).not.toContain('MILLS');
  });

  it('permits only the copy the principal read, and only a complete one (review)', async () => {
    const id = await make();
    await step(id, 'send', professor);
    const seen = await read(id);
    // The planner raises the price while the principal reads: that click permits nothing.
    await save(id, { pricePaise: 99_000 });
    const late = await step(id, 'decide', boss, { decision: 'permit', updatedAt: seen.updatedAt });
    expect(late.statusCode).toBe(409);
    expect(late.json<{ error: string }>().error).toBe('stale');
    expect((await step(id, 'decide', boss, { decision: 'permit' })).statusCode).toBe(400);
    // Emptied while it waits, it cannot be permitted at all.
    await save(id, { heldOn: null, startTime: null, endTime: null });
    const empty = await permit(id);
    expect(empty.statusCode).toBe(400);
    expect(empty.json<{ message: string }>().message).toContain('the date');
    expect((await read(id)).status).toBe('awaiting');
  });

  it('answers a lab that is not the college’s, and a date no calendar has, with 400 (review)', async () => {
    const foreignLab = (
      await call('POST', '/api/labs', foreignBoss, { name: 'Other college lab' }, b)
    ).json<{ id: string }>().id;
    for (const body of [
      { ...lunch, venue: null, labId: foreignLab },
      { ...lunch, venue: null, labId: '0198a2b0-0000-7000-8000-000000000002' },
      { ...lunch, heldOn: '0000-01-01' },
      { ...lunch, bookedOn: '9999-12-31' },
    ])
      expect((await call('POST', '/api/functions', professor, body)).statusCode).toBe(400);
  });

  it('looks at the lab again when a refused banquet order is sent again (review)', async () => {
    const labId = (
      await call('POST', '/api/labs', boss, { name: 'Banquet order resend lab' })
    ).json<{
      id: string;
    }>().id;
    const inLab = { ...lunch, venue: null, labId, heldOn: '2031-08-01' };
    const first = await make(inLab);
    await step(first, 'send', professor);
    await step(first, 'decide', boss, { decision: 'refuse', reason: 'Not this week.' });
    // Refused, it holds no booking: another function takes the lab unwarned.
    await make(inLab);
    const again = await step(first, 'send', professor);
    expect(again.statusCode).toBe(409);
    expect(again.json<{ error: string }>().error).toBe('clash');
    expect((await step(first, 'send', professor, { bookAnyway: true })).json()).toEqual({
      status: 'awaiting',
    });
    expect((await read(first)).labClashAccepted).toBe(true);
  });

  it('keeps the booking party out of the audit log', async () => {
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'before', 'after'])
        .where('entity_type', '=', 'function')
        .execute(),
    );
    expect(audit.length).toBeGreaterThan(10);
    // A change says which fields it touched, by name.
    expect(
      audit.some(
        (entry) =>
          entry.action === 'function.changed' &&
          JSON.stringify(entry.after).includes('"menu"') &&
          JSON.stringify(entry.after).includes('"note"'),
      ),
    ).toBe(true);
    const written = JSON.stringify(audit);
    for (const secret of ['Synthetic Traders', '9876543210', '4 Test Road'])
      expect(written).not.toContain(secret);
  });
});
