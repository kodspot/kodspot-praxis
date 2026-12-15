// The college's courses (Kishan, 15 Dec 2026): the principal changes them, a professor cannot, a
// course Praxis starts with is never removed, and one in use stays.
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  startApp,
  strongSession,
  type College,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let boss: string;
let professor: string;

interface Course {
  id: string;
  key: string | null;
  name: string;
  parentId: string | null;
  isOffered: boolean;
}

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const courses = async () => (await call('GET', '/api/catalogue/courses', boss)).json<Course[]>();
const add = async (name: string, parentId: string | null = null) =>
  call('POST', '/api/catalogue/courses', boss, { name, parentId });

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  boss = await strongSession(app, a, await newPerson(a, 'principal'));
  professor = await strongSession(app, a, await newPerson(a, 'professor'));
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('courses', () => {
  it('adds a main course at the end and one below it, refusing a repeated name or a third level', async () => {
    const made = await add('Chaat');
    expect(made.statusCode).toBe(200);
    const chaat = made.json<{ id: string }>().id;
    expect((await add('chaat')).statusCode).toBe(409);
    const below = await add('Sev puri', chaat);
    expect(below.statusCode).toBe(200);
    expect((await add('Deeper', below.json<{ id: string }>().id)).statusCode).toBe(400);
    const list = await courses();
    // A course below another follows it; the new main course comes last.
    expect(list.slice(-2).map((x) => x.name)).toEqual(['Chaat', 'Sev puri']);
  });

  it('moves a course one place up among its neighbours', async () => {
    const before = (await courses()).filter((x) => x.parentId === null);
    const second = before[1];
    expect(second).toBeDefined();
    const moved = await call('POST', `/api/catalogue/courses/${second?.id}/move`, boss, {
      direction: 'up',
    });
    expect(moved.statusCode).toBe(200);
    const after = (await courses()).filter((x) => x.parentId === null);
    expect(after[0]?.id).toBe(second?.id);
    expect(after[1]?.id).toBe(before[0]?.id);
  });

  it('renames and switches off a course, with the old values audited', async () => {
    const soup = (await courses()).find((x) => x.key === 'soup');
    const changed = await call('PATCH', `/api/catalogue/courses/${soup?.id}`, boss, {
      name: 'Soups',
      isOffered: false,
    });
    expect(changed.statusCode).toBe(200);
    expect((await courses()).find((x) => x.key === 'soup')).toMatchObject({
      name: 'Soups',
      isOffered: false,
    });
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'before'])
        .where('entity_id', '=', soup?.id ?? '')
        .where('action', '=', 'course.updated')
        .executeTakeFirst(),
    );
    expect(audit).toMatchObject({
      action: 'course.updated',
      before: { name: 'Soup', isOffered: true },
    });
  });

  it('never removes a course Praxis starts with, nor one with a course below it; removes an unused one', async () => {
    const list = await courses();
    const dessert = list.find((x) => x.key === 'dessert');
    expect(
      (await call('POST', `/api/catalogue/courses/${dessert?.id}/remove`, boss)).statusCode,
    ).toBe(409);
    const chaat = list.find((x) => x.name === 'Chaat');
    expect(
      (await call('POST', `/api/catalogue/courses/${chaat?.id}/remove`, boss)).statusCode,
    ).toBe(409);
    const sevPuri = list.find((x) => x.name === 'Sev puri');
    expect(
      (await call('POST', `/api/catalogue/courses/${sevPuri?.id}/remove`, boss)).statusCode,
    ).toBe(200);
    expect(
      (await call('POST', `/api/catalogue/courses/${chaat?.id}/remove`, boss)).statusCode,
    ).toBe(200);
    expect((await courses()).some((x) => x.name === 'Chaat')).toBe(false);
  });

  it('refuses every change to a professor, who still reads them', async () => {
    const [first] = await courses();
    expect((await call('GET', '/api/catalogue/courses', professor)).statusCode).toBe(200);
    expect(
      (await call('POST', '/api/catalogue/courses', professor, { name: 'Mine' })).statusCode,
    ).toBe(403);
    expect(
      (await call('PATCH', `/api/catalogue/courses/${first?.id}`, professor, { name: 'Mine' }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await call('POST', `/api/catalogue/courses/${first?.id}/move`, professor, {
          direction: 'down',
        })
      ).statusCode,
    ).toBe(403);
  });
});
