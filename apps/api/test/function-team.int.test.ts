// Phase 23b, a function's team: the college's duties, staff and students of any batch put on a
// function with a duty, what each of them reads (never the customer), what the menu needs and
// costs, the updates, and who is told of what (Kishan, 24 Dec 2026), through the API.
import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collect } from '../../worker/src/bundle.ts';
import { erasePerson } from '../../worker/src/erasure.ts';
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
let waiter: Person;
let outsider: Person;
let foreigner: Person;
let boss: string;
let chef: string;
let pupil: string;
let stranger: string;
let foreignBoss: string;
let fid: string;
const duty: Record<string, string> = {};

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const call = (method: Method, url: string, cookie: string, payload?: object, college = a) =>
  app.inject(college.host, { method, url, cookie, ...(payload ? { payload } : {}) });

const lunch = {
  nature: 'Lunch',
  partyName: 'Synthetic Traders',
  billTo: 'Synthetic Traders, 4 Test Road',
  bookedBy: null,
  partyMobile: '9876543210',
  idCopyCollected: false,
  paymentMode: 'Cheque',
  pricePaise: 35_000,
  heldOn: '2031-05-23',
  startTime: '12:30',
  endTime: '14:00',
  bookedOn: null,
  labId: null,
  venue: 'Basic Training Restaurant',
  seating: 'Buffet',
  paxMin: 15,
  paxMax: 20,
  service: 'Buffet',
  vips: 'A named guest',
  specialArrangements: 'A mike on the stage',
  entranceExit: null,
  visitorBook: null,
  flowers: null,
  otherArrangements: null,
  note: 'The planners only',
  menu: ['  jeera   RICE ', 'Mystery dish'],
};

interface Member {
  userId: string;
  dutyId: string;
  duty: string;
  seen: boolean;
  student: boolean;
}
interface Planner {
  as: string;
  status: string;
  updatedAt: string;
  menu: string[];
  inCatalogue: boolean[];
  team: Member[];
  updates: { kind: string; body: string }[];
  updatesCapped: boolean;
  needs: {
    pax: number;
    lines: { name: string; need: string }[];
    notInCatalogue: string[];
    costPaise: number | null;
    perHeadPaise: number | null;
    noRate: number;
  } | null;
}
const plan = async () => (await call('GET', `/api/functions/${fid}`, boss)).json<Planner>();
const save = async (changes: object) =>
  call('PUT', `/api/functions/${fid}`, boss, {
    ...lunch,
    ...changes,
    updatedAt: (await plan()).updatedAt,
  });
/** Puts a person on the function with a duty (or gives them another); null takes them off. */
const place = (person: { id: string }, dutyId: string | null, cookie = boss, college = a) =>
  dutyId
    ? call('PUT', `/api/functions/${fid}/team/${person.id}`, cookie, { dutyId }, college)
    : call('DELETE', `/api/functions/${fid}/team/${person.id}`, cookie, undefined, college);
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
  let foreignPrincipal: Person;
  [principal, cook, waiter, outsider, foreignPrincipal, foreigner] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'chef'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(b, 'principal'),
    newPerson(b, 'student'),
  ]);
  [boss, chef, foreignBoss] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, cook),
    strongSession(app, b, foreignPrincipal),
  ]);
  [pupil, stranger] = await Promise.all([
    signIn(app, a, waiter).then((s) => s.cookie),
    signIn(app, a, outsider).then((s) => s.cookie),
  ]);
  await call('PUT', '/api/settings/functions', boss, { enabled: true });
  await call('PUT', '/api/settings/functions', foreignBoss, { enabled: true }, b);
  // A dish with a recipe and a college rate: 500 g of rice for 10, at ₹95 a kg.
  await runWithTenant(a.id, async () => {
    const units = await db.selectFrom('units').select(['id', 'code']).execute();
    const unit = (code: string) => units.find((u) => u.code === code)?.id ?? '';
    const rice = await db
      .insertInto('ingredients')
      .values({ name: 'Rice', normalized_name: 'rice', default_unit_id: unit('kg') })
      .returning('id')
      .executeTakeFirstOrThrow();
    const dish = await db
      .insertInto('dishes')
      .values({ code: 'FT-01', name: 'Jeera Rice', base_pax: 10 })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('dish_ingredients')
      .values({
        dish_id: dish.id,
        ingredient_id: rice.id,
        quantity: '500',
        unit_id: unit('g'),
        position: 0,
      })
      .execute();
    await db
      .insertInto('ingredient_rates')
      .values({
        ingredient_id: rice.id,
        price_paise: 9500,
        pack_quantity: '1',
        pack_unit_id: unit('kg'),
        set_by: principal.id,
      })
      .execute();
  });
  fid = (await call('POST', '/api/functions', boss, lunch)).json<{ id: string }>().id;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('Phase 23b: a banquet order’s team', () => {
  it('starts a college with its duties, which those who plan change', async () => {
    const list = (await call('GET', '/api/functions/duties', boss)).json<
      { id: string; name: string; isKitchen: boolean; status: string }[]
    >();
    expect(list.map((d) => d.name)).toEqual([
      'In charge',
      'Chef',
      'Kitchen',
      'Service',
      'Buffet counter',
      'Table setup',
      'Reception',
      'Stewarding',
      'Stores',
    ]);
    for (const d of list) duty[d.name] = d.id;
    expect(list.filter((d) => d.isKitchen).map((d) => d.name)).toEqual(['Chef', 'Kitchen']);
    // The team reads no setup; another college has its own list.
    for (const cookie of [chef, pupil])
      expect((await call('GET', '/api/functions/duties', cookie)).statusCode).toBe(404);
    expect((await call('POST', '/api/functions/duties', chef, { name: 'Bar' })).statusCode).toBe(
      403,
    );
    const bar = await call('POST', '/api/functions/duties', boss, { name: 'Bar' });
    duty.Bar = bar.json<{ id: string }>().id;
    expect((await call('POST', '/api/functions/duties', boss, { name: 'bar' })).statusCode).toBe(
      409,
    );
    expect(
      (await call('PATCH', `/api/functions/duties/${duty.Bar}`, foreignBoss, { name: 'X' }, b))
        .statusCode,
    ).toBe(404);
    expect(
      (await call('PATCH', `/api/functions/duties/${duty.Bar}`, boss, { archived: true }))
        .statusCode,
    ).toBe(200);
  });

  it('finds people of the college for a team, for those who plan only', async () => {
    const found = (await call('GET', '/api/functions/people?q=Synth', boss)).json<
      { id: string; student: boolean }[]
    >();
    const ids = found.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([cook.id, waiter.id, outsider.id]));
    expect(ids).not.toContain(foreigner.id);
    expect(found.find((p) => p.id === waiter.id)?.student).toBe(true);
    expect((await call('GET', '/api/functions/people?q=S', boss)).statusCode).toBe(400);
    for (const cookie of [chef, pupil])
      expect((await call('GET', '/api/functions/people?q=Synth', cookie)).statusCode).toBe(403);
  });

  it('puts staff and students on a banquet order, each with a duty, and tells them at once', async () => {
    // Before anyone is on it, the team sees no function at all.
    expect((await call('GET', '/api/functions', chef)).json()).toMatchObject({
      show: false,
      functions: [],
    });
    expect((await call('GET', `/api/functions/${fid}`, chef)).statusCode).toBe(404);
    expect((await place(cook, duty.Chef ?? '')).statusCode).toBe(200);
    // An id in capitals is the same person: put on once, told once (review).
    expect((await place({ id: waiter.id.toUpperCase() }, duty.Service ?? '')).statusCode).toBe(200);
    expect((await place(waiter, duty.Service ?? '')).statusCode).toBe(200);
    expect(await inbox(waiter, 'function_assigned')).toHaveLength(1);
    // Told at once, and that it is provisional: the principal has not permitted it yet.
    for (const [person, as] of [
      [cook, 'Chef'],
      [waiter, 'Service'],
    ] as const) {
      const told = (await inbox(person, 'function_assigned')).at(-1);
      expect(told?.title).toBe('You are put on a banquet order');
      expect(told?.body).toContain(`as ${as}`);
      expect(told?.body).toContain('provisional');
      expect(told?.body).not.toContain('Synthetic Traders');
    }
    expect((await plan()).team.map((m) => [m.userId, m.duty, m.student])).toEqual([
      [cook.id, 'Chef', false],
      [waiter.id, 'Service', true],
    ]);
    // Only people of this college, once each, on a duty in use; and only by those who plan.
    expect((await place(foreigner, duty.Chef ?? '')).statusCode).toBe(400);
    expect((await place(outsider, duty.Bar ?? '')).statusCode).toBe(400);
    expect((await place(outsider, duty.Service ?? '', chef)).statusCode).toBe(403);
    // The other college's principal finds no such function.
    expect((await place(foreigner, null, foreignBoss, b)).statusCode).toBe(404);
    expect((await plan()).team).toHaveLength(2);
    // The same change sent twice at once (two planners, or a double tap) is made once. A change
    // names one person, so no planner's older copy can take someone else off (review).
    await Promise.all([place(outsider, duty.Kitchen ?? ''), place(outsider, duty.Kitchen ?? '')]);
    expect((await plan()).team).toHaveLength(3);
    await place(outsider, null);
    expect((await plan()).team.map((m) => m.userId).toSorted()).toEqual(
      [cook.id, waiter.id].toSorted(),
    );
    // A planner who puts themselves on has read it, and can say so again after a change.
    await place(principal, duty['In charge'] ?? '');
    expect(await plan()).toMatchObject({ mySeen: true });
    await place(principal, null);
    expect(await plan()).toMatchObject({ mySeen: null });
  });

  it('shows the team their banquet order and never the customer, the price or the planners’ note', async () => {
    for (const cookie of [chef, pupil]) {
      const list = (await call('GET', '/api/functions', cookie)).json<{
        show: boolean;
        mayPlan: boolean;
        functions: { id: string; partyName: string | null; myDuty: string | null }[];
      }>();
      expect(list).toMatchObject({ show: true, mayPlan: false });
      expect(list.functions).toHaveLength(1);
      expect(list.functions[0]?.partyName).toBeNull();
      const page = await call('GET', `/api/functions/${fid}`, cookie);
      expect(page.statusCode).toBe(200);
      for (const secret of [
        'Synthetic Traders',
        '9876543210',
        '4 Test Road',
        'Cheque',
        'pricePaise',
        '35000',
        'A named guest',
        'The planners only',
        'costPaise":4',
        'urn',
      ])
        expect(page.body).not.toContain(secret);
    }
    const mine = (await call('GET', `/api/functions/${fid}`, pupil)).json<{
      as: string;
      myDuty: string;
      arrangements: object | null;
      needs: object | null;
      team: { name: string; duty: string }[];
    }>();
    // A student: their duty and who else is on it; no arrangements (free text) and no quantities.
    expect(mine).toMatchObject({
      as: 'member',
      myDuty: 'Service',
      arrangements: null,
      needs: null,
    });
    expect(mine.team).toHaveLength(2);
    // A chef: the arrangements, and what the menu needs without its cost.
    const cooks = (await call('GET', `/api/functions/${fid}`, chef)).json<{
      arrangements: { special: string } | null;
      needs: { costPaise: number | null; lines: object[] } | null;
    }>();
    expect(cooks.arrangements?.special).toBe('A mike on the stage');
    expect(cooks.needs).toMatchObject({ costPaise: null, perHeadPaise: null });
    expect(cooks.needs?.lines).toHaveLength(1);
    // Someone not on it, and the team with a planner's change, get nothing.
    expect((await call('GET', `/api/functions/${fid}`, stranger)).statusCode).toBe(404);
    expect((await call('GET', '/api/functions', stranger)).json()).toMatchObject({ show: false });
    expect((await call('PUT', `/api/functions/${fid}`, chef, lunch)).statusCode).toBe(403);
  });

  it('links menu lines to the Catalogue by name and estimates what they need and cost', async () => {
    const seen = await plan();
    expect(seen.inCatalogue).toEqual([true, false]);
    // 500 g for 10 is 1 kg for 20, at ₹95 a kg: ₹95, ₹4.75 a head.
    expect(seen.needs).toMatchObject({
      pax: 20,
      lines: [{ name: 'Rice', need: '1 kg' }],
      notInCatalogue: ['Mystery dish'],
      costPaise: 9500,
      perHeadPaise: 475,
      noRate: 0,
    });
  });

  it('tells the team of a new date, the kitchen of a new menu, and asks them to read it again', async () => {
    const shown = (await call('GET', `/api/functions/${fid}`, chef)).json<{ changedAt: string }>()
      .changedAt;
    await call('POST', `/api/functions/${fid}/seen`, chef, { changedAt: shown });
    expect((await plan()).team.find((m) => m.userId === cook.id)?.seen).toBe(true);
    expect(
      (await call('POST', `/api/functions/${fid}/seen`, stranger, { changedAt: shown })).statusCode,
    ).toBe(404);

    const before = {
      cook: (await inbox(cook, 'function_changed')).length,
      waiter: (await inbox(waiter, 'function_changed')).length,
    };
    // The menu alone: the kitchen is told, the service is not.
    await save({ menu: ['Jeera Rice', 'Dal tadka'] });
    expect(await inbox(cook, 'function_changed')).toHaveLength(before.cook + 1);
    expect(await inbox(waiter, 'function_changed')).toHaveLength(before.waiter);
    expect((await plan()).team.find((m) => m.userId === cook.id)?.seen).toBe(false);
    // The date: everyone on it is told, with the new day.
    await save({ menu: ['Jeera Rice', 'Dal tadka'], heldOn: '2031-05-24' });
    const told = (await inbox(waiter, 'function_changed')).at(-1);
    expect(told?.title).toBe('The date, time or venue of your banquet order has changed');
    expect(told?.body).toContain('24-May-2031');
    // The note and the arrangements concern no one's inbox.
    await save({ menu: ['Jeera Rice', 'Dal tadka'], heldOn: '2031-05-24', note: 'Again' });
    expect(await inbox(waiter, 'function_changed')).toHaveLength(before.waiter + 1);
    // The student reads the change in the function's updates.
    const page = (await call('GET', `/api/functions/${fid}`, pupil)).json<{
      updates: { kind: string; body: string }[];
    }>();
    expect(page.updates.map((u) => u.kind)).toEqual(['menu', 'terms']);
    expect(page.updates.at(-1)?.body).toContain('24-May-2031');

    // "I have read it" from a page shown before the change reads nothing (audit A68).
    const old = await call('POST', `/api/functions/${fid}/seen`, chef, { changedAt: shown });
    expect(old.statusCode).toBe(409);
    expect(old.json<{ error: string }>().error).toBe('stale');
    expect((await plan()).team.find((m) => m.userId === cook.id)?.seen).toBe(false);
    const now = (await call('GET', `/api/functions/${fid}`, chef)).json<{ changedAt: string }>();
    await call('POST', `/api/functions/${fid}/seen`, chef, { changedAt: now.changedAt });
    expect((await plan()).team.find((m) => m.userId === cook.id)?.seen).toBe(true);
  });

  it('keeps a note to the planners, the kitchen or the whole team, as it is addressed', async () => {
    const note = (body: string, audience?: string) =>
      call('POST', `/api/functions/${fid}/updates`, boss, {
        body,
        ...(audience ? { audience } : {}),
      });
    await note('Customer wants less oil');
    await note('Start the dal by ten', 'kitchen');
    await note('Wear the full uniform', 'team');
    expect(
      (await call('POST', `/api/functions/${fid}/updates`, chef, { body: 'Hi' })).statusCode,
    ).toBe(403);
    const notes = async (cookie: string) =>
      (await call('GET', `/api/functions/${fid}`, cookie))
        .json<{ updates: { kind: string; body: string }[] }>()
        .updates.filter((u) => u.kind === 'note')
        .map((u) => u.body);
    expect(await notes(boss)).toHaveLength(3);
    expect(await notes(chef)).toEqual(['Start the dal by ten', 'Wear the full uniform']);
    expect(await notes(pupil)).toEqual(['Wear the full uniform']);
    // Told that there is a note; the words stay on the function.
    expect((await inbox(waiter, 'function_changed')).at(-1)?.title).toBe(
      'A note on your banquet order',
    );
    expect(JSON.stringify(await inbox(waiter, 'function_changed'))).not.toContain('uniform');
    // The same note sent again after a lost answer is added, and told, once (audit A77).
    const told = (await inbox(waiter, 'function_changed')).length;
    const clientId = randomUUID();
    const send = (body: string) =>
      call('POST', `/api/functions/${fid}/updates`, boss, { body, audience: 'team', clientId });
    expect(
      (await Promise.all([send('Be early'), send('Be early')])).map((r) => r.statusCode),
    ).toEqual([200, 200]);
    expect((await notes(pupil)).filter((n) => n === 'Be early')).toHaveLength(1);
    expect(await inbox(waiter, 'function_changed')).toHaveLength(told + 1);
    expect((await send('Be late')).statusCode).toBe(409);
  });

  it('shows the newest updates of a long thread, and says the oldest are left out (audit A47)', async () => {
    const long = (
      await call('POST', '/api/functions', boss, { ...lunch, heldOn: '2031-10-01' })
    ).json<{ id: string }>().id;
    await runWithTenant(a.id, () =>
      db
        .insertInto('function_updates')
        .values(
          Array.from({ length: 205 }, (_, i) => ({
            function_id: long,
            kind: 'team',
            body: `Team: 1 put on (${i}).`,
            audience: 'team',
            created_at: new Date(Date.UTC(2026, 0, 1, 0, i)),
          })),
        )
        .execute(),
    );
    await call('POST', `/api/functions/${long}/updates`, boss, { body: 'The newest note' });
    const seen = (await call('GET', `/api/functions/${long}`, boss)).json<{
      updates: { body: string }[];
      updatesCapped: boolean;
    }>();
    expect(seen.updates).toHaveLength(200);
    // Oldest first, as before, ending with the newest.
    expect(seen.updates.at(-1)?.body).toBe('The newest note');
    expect(seen.updates[0]?.body).toBe('Team: 1 put on (6).');
    expect(seen.updatesCapped).toBe(true);
    expect((await plan()).updatesCapped).toBe(false);
  });

  it('confirms the team when the principal permits, and tells them when it is withdrawn or they are taken off', async () => {
    await call('POST', `/api/functions/${fid}/send`, boss);
    await call('POST', `/api/functions/${fid}/decide`, boss, {
      decision: 'permit',
      updatedAt: (await plan()).updatedAt,
    });
    expect((await inbox(waiter, 'function_changed')).at(-1)?.title).toBe(
      'Your place on a banquet order is confirmed',
    );
    // Someone put on a permitted function is told it is confirmed.
    await place(waiter, duty['Buffet counter'] ?? '');
    await place(outsider, duty.Service ?? '');
    expect((await inbox(outsider, 'function_assigned')).at(-1)?.body).toContain('It is confirmed.');
    expect((await inbox(waiter, 'function_assigned')).at(-1)).toMatchObject({
      title: 'Your duty on a banquet order has changed',
    });
    // Taken off: told, and the function is theirs to read no more.
    await place(outsider, null);
    expect((await inbox(outsider, 'function_assigned')).at(-1)?.title).toBe(
      'You are taken off a banquet order',
    );
    expect((await call('GET', `/api/functions/${fid}`, stranger)).statusCode).toBe(404);
    // The team's updates name no one.
    const updates = (await plan()).updates.filter((u) => u.kind === 'team').map((u) => u.body);
    expect(updates.at(-1)).toBe('Team: 1 taken off.');
    expect(JSON.stringify(updates)).not.toContain('Synthetic');

    await call('POST', `/api/functions/${fid}/withdraw`, boss, { reason: 'Inspection that day' });
    expect((await inbox(cook, 'function_changed')).at(-1)?.title).toBe(
      'A banquet order you are on is not permitted for now',
    );
    expect((await call('GET', `/api/functions/${fid}`, pupil)).json()).toMatchObject({
      status: 'withdrawn',
    });
  });

  it('erases a person’s place on a banquet order with them, and shows it in their own data without the customer (review)', async () => {
    const mine = await runWithTenant(a.id, () => collect(db, waiter.id, new Date()));
    expect(mine.data.functions).toHaveLength(1);
    expect(mine.data.functions[0]).toMatchObject({ nature: 'Lunch', duty: 'Buffet counter' });
    const written = JSON.stringify(mine.data.functions);
    for (const secret of ['Synthetic Traders', '9876543210', '4 Test Road', '35000'])
      expect(written).not.toContain(secret);

    // A second student, put on and then erased: no place left, and the locked archive holds it.
    const gone = await newPerson(a, 'student');
    const other = (
      await call('POST', '/api/functions', boss, { ...lunch, heldOn: '2031-09-01' })
    ).json<{ id: string }>().id;
    await call('PUT', `/api/functions/${other}/team/${gone.id}`, boss, { dutyId: duty.Service });
    await call('POST', `/api/people/${gone.id}/delete`, boss, { reason: 'Asked to be erased' });
    expect(
      await runWithTenant(a.id, () =>
        erasePerson({ db, storage: app.storage }, gone.id, new Date(Date.now() + 20 * 86_400_000)),
      ),
    ).toBe('erased');
    expect(
      await runWithTenant(a.id, () =>
        db.selectFrom('function_assignments').select('id').where('user_id', '=', gone.id).execute(),
      ),
    ).toEqual([]);
    // The locked archive holds them; no role of the app may read what it holds.
    expect(
      await runWithTenant(a.id, () =>
        db.selectFrom('erasure_archive').select('id').where('user_id', '=', gone.id).execute(),
      ),
    ).not.toEqual([]);
    // The function itself is untouched, and its team is one fewer.
    expect(
      (await call('GET', `/api/functions/${other}`, boss)).json<{ team: object[] }>().team,
    ).toEqual([]);
  });

  it('leaves the team of a cancelled banquet order as it was', async () => {
    await call('POST', `/api/functions/${fid}/cancel`, boss, { reason: 'Called off' });
    expect((await inbox(waiter, 'function_changed')).at(-1)?.title).toBe(
      'A banquet order you are on is cancelled',
    );
    expect((await place(cook, null)).statusCode).toBe(409);
    expect((await plan()).team).toHaveLength(2);
  });
});
