// Students under 18 and the age question (Kishan, 15 Dec 2026; ADR-0029): no parent's letter is
// needed unless the college asks for one, and a student added without a date of birth is asked once.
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
let boss: string;
let professor: string;

const call = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};
const setUser = (person: Person, values: { date_of_birth?: string; age_confirmed_at?: null }) =>
  runWithTenant(a.id, () =>
    db.updateTable('users').set(values).where('id', '=', person.id).execute(),
  );
const user = (person: Person) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('users')
      .select(['date_of_birth', 'age_confirmed_at'])
      .where('id', '=', person.id)
      .executeTakeFirstOrThrow(),
  );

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

describe('J1.8 a student under 18', () => {
  it('turns optional features on with their own consent while the college asks for no letter', async () => {
    const student = await newPerson(a, 'student');
    await setUser(student, { date_of_birth: yearsAgo(16) });
    const { cookie } = await signIn(app, a, student);
    const privacy = (await call('GET', '/api/me/privacy', cookie)).json<{
      minor: boolean;
      purposes: { key: string; locked: boolean }[];
    }>();
    expect(privacy.minor).toBe(false);
    expect(privacy.purposes.every((p) => !p.locked)).toBe(true);
    const on = await call('POST', '/api/me/privacy/consents', cookie, {
      purpose: 'social_sharing',
      on: true,
    });
    expect(on.statusCode).toBe(200);
  });

  it('waits for the letter again once the principal asks for one, and the change is audited', async () => {
    expect(
      (await call('PUT', '/api/settings/minors', professor, { parentLetter: true })).statusCode,
    ).toBe(403);
    const set = await call('PUT', '/api/settings/minors', boss, { parentLetter: true });
    expect(set.json()).toEqual({ parentLetter: true });
    const student = await newPerson(a, 'student');
    await setUser(student, { date_of_birth: yearsAgo(16) });
    const { cookie } = await signIn(app, a, student);
    const refused = await call('POST', '/api/me/privacy/consents', cookie, {
      purpose: 'social_sharing',
      on: true,
    });
    expect(refused.statusCode).toBe(403);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('action', '=', 'settings.minors_changed')
        .executeTakeFirstOrThrow(),
    );
    expect(audit).toMatchObject({ before: { parentLetter: false }, after: { parentLetter: true } });
    await call('PUT', '/api/settings/minors', boss, { parentLetter: false });
  });
});

describe('the age question', () => {
  it('asks a student added without a date of birth once; "18 or over" keeps no date', async () => {
    const student = await newPerson(a, 'student');
    await setUser(student, { age_confirmed_at: null });
    const { cookie } = await signIn(app, a, student);
    const me = async () => (await call('GET', '/api/me', cookie)).json<{ ageRequired: boolean }>();
    expect((await me()).ageRequired).toBe(true);
    expect((await call('POST', '/api/me/age', cookie, {})).statusCode).toBe(400);
    expect((await call('POST', '/api/me/age', cookie, { adult: true })).statusCode).toBe(200);
    expect((await me()).ageRequired).toBe(false);
    expect((await user(student)).date_of_birth).toBeNull();
    // Afterwards only the principal changes it.
    expect((await call('POST', '/api/me/age', cookie, { adult: true })).statusCode).toBe(409);
  });

  it('keeps the date of a student under 18, and refuses a day in the future', async () => {
    const student = await newPerson(a, 'student');
    await setUser(student, { age_confirmed_at: null });
    const { cookie } = await signIn(app, a, student);
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect((await call('POST', '/api/me/age', cookie, { dateOfBirth: tomorrow })).statusCode).toBe(
      400,
    );
    const sixteen = yearsAgo(16);
    expect((await call('POST', '/api/me/age', cookie, { dateOfBirth: sixteen })).statusCode).toBe(
      200,
    );
    expect((await user(student)).date_of_birth).toBe(sixteen);
  });

  it('is answered by the principal giving the date of birth, which is not kept for an adult', async () => {
    const student = await newPerson(a, 'student');
    await setUser(student, { age_confirmed_at: null });
    const { cookie } = await signIn(app, a, student);
    const given = await app.inject(a.host, {
      method: 'PATCH',
      url: `/api/people/${student.id}`,
      cookie: boss,
      payload: { dateOfBirth: yearsAgo(20) },
    });
    expect(given.statusCode).toBe(200);
    expect(
      (await call('GET', '/api/me', cookie)).json<{ ageRequired: boolean }>().ageRequired,
    ).toBe(false);
    const row = await user(student);
    expect(row.date_of_birth).toBeNull();
    expect(row.age_confirmed_at).not.toBeNull();
  });

  it('never asks staff', async () => {
    const teacher = await newPerson(a, 'professor');
    await setUser(teacher, { age_confirmed_at: null });
    const session = await strongSession(app, a, teacher);
    expect(
      (await call('GET', '/api/me', session)).json<{ ageRequired: boolean }>().ageRequired,
    ).toBe(false);
  });
});
