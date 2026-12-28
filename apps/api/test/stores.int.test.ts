// Phase 21b, the college's stores: turned on by the principal, who makes stores, gives them to
// Stores Managers and says which lab draws from which (Kishan, 21 Dec 2026), through the API.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDbs,
  newCollege,
  newPerson,
  platformDb,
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
let boss: string;
let professor: string;
let prof: Person;
let keeper: Person;
let keeperCookie: string;
let pupil: Person;
let pupilCookie: string;
let foreignBoss: string;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';
const call = (method: Method, url: string, cookie: string, payload?: object, college = a) =>
  app.inject(college.host, { method, url, cookie, ...(payload ? { payload } : {}) });
interface Store {
  id: string;
  name: string;
  isDefault: boolean;
  status: string;
  mine: boolean;
  labs: { id: string; name: string }[];
  managers?: { id: string; name: string }[];
}
const stores = async (cookie: string) =>
  (await call('GET', '/api/stores', cookie)).json<{ enabled: boolean; stores: Store[] }>();

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  let principal: Person;
  let foreignPrincipal: Person;
  [principal, prof, foreignPrincipal] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(b, 'principal'),
  ]);
  [keeper, pupil] = await Promise.all([newPerson(a, 'stores_manager'), newPerson(a, 'student')]);
  [boss, professor, keeperCookie, foreignBoss] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
    strongSession(app, a, keeper),
    strongSession(app, b, foreignPrincipal),
  ]);
  pupilCookie = (await signIn(app, a, pupil)).cookie;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('Phase 21b: the college’s stores', () => {
  it('is off until the principal turns it on, which makes the main store', async () => {
    expect(await stores(boss)).toEqual({ enabled: false, stores: [] });
    // Only the principal changes the setting.
    for (const cookie of [keeperCookie, professor, pupilCookie])
      expect(
        (await call('PUT', '/api/settings/stores', cookie, { enabled: true })).statusCode,
      ).toBe(403);
    expect((await call('PUT', '/api/settings/stores', boss, { enabled: true })).json()).toEqual({
      enabled: true,
      defaultRate: 'catalogue',
    });
    // Turning it on again makes no second store.
    await call('PUT', '/api/settings/stores', boss, { enabled: true });
    const seen = await stores(boss);
    expect(seen.enabled).toBe(true);
    expect(seen.stores).toHaveLength(1);
    expect(seen.stores[0]).toMatchObject({
      name: 'Main store',
      isDefault: true,
      status: 'active',
      mine: true,
      labs: [],
      managers: [],
    });
  });

  it('shows the stores to a Stores Manager, never to a student or a professor without the right', async () => {
    const seen = await stores(keeperCookie);
    expect(seen.stores).toHaveLength(1);
    // Not theirs until the principal gives it; and no names of who manages it.
    expect(seen.stores[0]?.mine).toBe(false);
    expect(seen.stores[0]).not.toHaveProperty('managers');
    expect((await call('GET', '/api/stores', pupilCookie)).statusCode).toBe(403);
    expect((await call('GET', '/api/stores', professor)).statusCode).toBe(403);
    // A Stores Manager sees no people, no practicals and no sheets, and sets nothing up.
    for (const url of ['/api/people', '/api/sessions', '/api/records/mine', '/api/settings/stores'])
      expect((await call('GET', url, keeperCookie)).statusCode).toBe(403);
    expect((await call('POST', '/api/stores', keeperCookie, { name: 'Mine' })).statusCode).toBe(
      403,
    );
  });

  it('asks a principal whose check is over 10 minutes old to confirm again before giving a store (audit A83)', async () => {
    const other = await newPerson(a, 'principal');
    const stale = await strongSession(app, a, other);
    const main = (await stores(boss)).stores.find((s) => s.isDefault)?.id ?? '';
    const give = () => call('PUT', `/api/stores/${main}/managers`, stale, { userIds: [keeper.id] });
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', other.id)
      .execute();
    const refused = await give();
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: 'recent_check_required' });
    expect((await stores(boss)).stores.find((s) => s.id === main)?.managers).toEqual([]);
    // Checked a moment ago, the same change goes through.
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date() })
      .where('user_id', '=', other.id)
      .execute();
    expect((await give()).statusCode).toBe(200);
    expect(
      (await call('PUT', `/api/stores/${main}/managers`, boss, { userIds: [] })).statusCode,
    ).toBe(200);
  });

  it('lets the principal add stores, give each to its managers and say which lab uses which', async () => {
    const made = await call('POST', '/api/stores', boss, { name: 'Bakery store' });
    expect(made.statusCode).toBe(200);
    const bakery = made.json<{ id: string }>().id;
    const again = await call('POST', '/api/stores', boss, { name: 'bakery STORE' });
    expect(again.statusCode).toBe(409);
    expect((await call('POST', '/api/stores', boss, { name: ' ' })).statusCode).toBe(400);
    // Only someone who may keep stores can be given one.
    const give = (userIds: string[]) =>
      call('PUT', `/api/stores/${bakery}/managers`, boss, { userIds });
    expect((await give([pupil.id])).statusCode).toBe(400);
    expect((await give([keeper.id, keeper.id])).statusCode).toBe(200);
    expect(
      (await call('GET', '/api/stores/candidates', boss)).json<{ id: string }[]>().map((x) => x.id),
    ).toEqual([keeper.id]);
    // The manager's own view: theirs is the bakery store only.
    expect((await stores(keeperCookie)).stores.map((s) => [s.name, s.mine])).toEqual([
      ['Main store', false],
      ['Bakery store', true],
    ]);
    expect(
      (await stores(boss)).stores.find((s) => s.id === bakery)?.managers?.map((m) => m.id),
    ).toEqual([keeper.id]);
    // A lab draws from the bakery store; an archived store gives its labs back to the main one.
    const lab = (await call('POST', '/api/labs', boss, { name: 'Bakery lab' })).json<{
      id: string;
    }>().id;
    const use = (storeId: string | null) =>
      call('PUT', `/api/labs/${lab}/store`, boss, { storeId });
    expect((await use(bakery)).statusCode).toBe(200);
    expect((await stores(boss)).stores.find((s) => s.id === bakery)?.labs).toEqual([
      { id: lab, name: 'Bakery lab' },
    ]);
    expect((await use(pupil.id)).statusCode).toBe(400);
    const change = (id: string, body: object, cookie = boss, college = a) =>
      call('PATCH', `/api/stores/${id}`, cookie, body, college);
    expect((await change(bakery, { name: 'Bakery and pastry' })).statusCode).toBe(200);
    expect((await change(bakery, { archived: true })).statusCode).toBe(200);
    const after = await stores(boss);
    expect(after.stores.find((s) => s.id === bakery)).toMatchObject({
      name: 'Bakery and pastry',
      status: 'archived',
      labs: [],
    });
    // An archived store is not shown to its manager, and cannot take a lab.
    expect((await stores(keeperCookie)).stores.map((s) => s.name)).toEqual(['Main store']);
    expect((await use(bakery)).statusCode).toBe(400);
    // The main store is always in use; another college's store is not found.
    const main = after.stores.find((s) => s.isDefault)?.id ?? '';
    expect((await change(main, { archived: true })).statusCode).toBe(400);
    expect((await change(main, { name: 'Theirs' }, foreignBoss, b)).statusCode).toBe(404);
    expect((await change(main, { name: 'Mine' }, keeperCookie)).statusCode).toBe(403);
  });

  it('lets the principal take off a manager who was blocked, and give a store to a professor they allow (review)', async () => {
    const store = (await call('POST', '/api/stores', boss, { name: 'Pastry store' })).json<{
      id: string;
    }>().id;
    const give = (userIds: string[]) =>
      call('PUT', `/api/stores/${store}/managers`, boss, { userIds });
    const other = await newPerson(a, 'stores_manager');
    expect((await give([other.id])).statusCode).toBe(200);
    // Blocked: no longer offered, and not given a store again, but still taken off.
    await platformDb
      .updateTable('users')
      .set({ status: 'blocked' })
      .where('id', '=', other.id)
      .execute();
    const candidates = async () =>
      (await call('GET', '/api/stores/candidates', boss)).json<{ id: string }[]>().map((x) => x.id);
    expect(await candidates()).not.toContain(other.id);
    expect((await give([other.id])).statusCode).toBe(200);
    expect((await give([])).statusCode).toBe(200);
    expect((await give([other.id])).statusCode).toBe(400);
    // A professor keeps stores only with the principal's grant.
    expect(await candidates()).not.toContain(prof.id);
    expect((await give([prof.id])).statusCode).toBe(400);
    expect(
      (
        await call('POST', `/api/people/${prof.id}/grants`, boss, {
          permission: 'stores.manage',
          effect: 'allow',
        })
      ).statusCode,
    ).toBe(200);
    await call('POST', `/api/people/${prof.id}/grants`, boss, {
      permission: 'stores.read',
      effect: 'allow',
    });
    expect(await candidates()).toContain(prof.id);
    expect((await give([prof.id])).statusCode).toBe(200);
    const seen = await stores(professor);
    expect(seen.stores.find((x) => x.id === store)?.mine).toBe(true);
    // A grant of the stores goes to professors only, never to a student.
    expect(
      (
        await call('POST', `/api/people/${pupil.id}/grants`, boss, {
          permission: 'stores.manage',
          effect: 'allow',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('never puts a Stores Manager in a batch (review)', async () => {
    const programme = (
      await call('POST', '/api/academic/programmes', boss, {
        name: 'Stores test programme',
        code: 'STP',
        durationSemesters: 6,
      })
    ).json<{ id: string }>().id;
    const batchId = (
      await call('POST', '/api/academic/batches', boss, {
        programmeId: programme,
        name: 'Stores test batch',
        startYear: 2026,
        courseEndsOn: '2029-05-31',
      })
    ).json<{ id: string }>().id;
    const added = await call('POST', '/api/people', boss, {
      name: 'Store Keeper',
      email: 'keeper.batch@example.com',
      role: 'stores_manager',
      batchId,
    });
    expect(added.statusCode).toBe(400);
    expect(JSON.stringify(added.json())).toContain('A Stores Manager is not in a batch');
    expect(
      (
        await call('POST', '/api/people', boss, {
          name: 'Store Keeper',
          email: 'keeper.nobatch@example.com',
          role: 'stores_manager',
        })
      ).statusCode,
    ).toBe(200);
  });
});

describe('audit A64: a store’s keepers, saved over an older list', () => {
  it('refuses a list made from a copy someone else changed since', async () => {
    const store = (
      await call('POST', '/api/stores', boss, { name: `Cold store ${Date.now()}` })
    ).json<{
      id: string;
    }>().id;
    const give = (userIds: string[], was: string[]) =>
      call('PUT', `/api/stores/${store}/managers`, boss, { userIds, was });
    // One principal gives it to the keeper.
    expect((await give([keeper.id], [])).statusCode).toBe(200);
    // Another, with the sheet opened before, saves the empty list it read.
    const stale = await give([], []);
    expect(stale.statusCode).toBe(409);
    expect(stale.json<{ error: string }>().error).toBe('stale');
    expect(
      (await stores(boss)).stores.find((s) => s.id === store)?.managers?.map((m) => m.id),
    ).toEqual([keeper.id]);
    // Made over what is there now, it is taken.
    expect((await give([], [keeper.id])).statusCode).toBe(200);
  });
});
