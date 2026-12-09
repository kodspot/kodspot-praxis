// Profiles (Kishan, 9 Dec 2026): each person fills in their own; the principal makes each field
// required, optional or hidden; staff who may see a person see what the college asks for.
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
let batchId: string;

type Profile = Record<
  'gender' | 'phone' | 'guardianName' | 'guardianRelation' | 'guardianPhone' | 'bloodGroup',
  string | null
>;
type View = { profile: Profile; modes: Record<string, string>; student: boolean };

const call = (method: 'GET' | 'PUT', url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });

const EMPTY: Profile = {
  gender: null,
  phone: null,
  guardianName: null,
  guardianRelation: null,
  guardianPhone: null,
  bloodGroup: null,
};
const FULL: Profile = {
  gender: 'female',
  phone: '+91 98765-43210',
  guardianName: 'Sunita Synthetic',
  guardianRelation: 'mother',
  guardianPhone: '98765 00000',
  bloodGroup: 'O+',
};

const modes = (m: Partial<Record<'gender' | 'phone' | 'guardian' | 'bloodGroup', string>>) =>
  call('PUT', '/api/settings/profiles', boss, {
    gender: 'optional',
    phone: 'optional',
    guardian: 'optional',
    bloodGroup: 'optional',
    ...m,
  });

async function studentIn(batch: string | null) {
  const person = await newPerson(a, 'student');
  if (batch)
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({ batch_id: batch, user_id: person.id, member_kind: 'student' })
        .execute(),
    );
  return { person, cookie: (await signIn(app, a, person)).cookie };
}

async function teacherOf(batch: string | null): Promise<{ person: Person; cookie: string }> {
  const person = await newPerson(a, 'professor');
  if (batch)
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({ batch_id: batch, user_id: person.id, member_kind: 'faculty' })
        .execute(),
    );
  return { person, cookie: await strongSession(app, a, person) };
}

const missing = async (cookie: string) =>
  (await call('GET', '/api/me', cookie)).json<{ profileMissing: string[] }>().profileMissing;

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  boss = await strongSession(app, a, await newPerson(a, 'principal'));
  const programme = await app.inject(a.host, {
    method: 'POST',
    url: '/api/academic/programmes',
    cookie: boss,
    payload: { name: 'Bachelor of Hotel Management', code: 'BHM', durationSemesters: 8 },
  });
  const batch = await app.inject(a.host, {
    method: 'POST',
    url: '/api/academic/batches',
    cookie: boss,
    payload: {
      programmeId: programme.json<{ id: string }>().id,
      name: '2026 A',
      startYear: 2026,
      courseEndsOn: '2030-05-31',
    },
  });
  batchId = batch.json<{ id: string }>().id;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('a person’s own profile', () => {
  it('starts empty and optional; the person fills it in, and only the field names are audited', async () => {
    await modes({});
    const { person, cookie } = await studentIn(batchId);
    expect((await call('GET', '/api/me/profile', cookie)).json<View>()).toEqual({
      profile: EMPTY,
      modes: {
        gender: 'optional',
        phone: 'optional',
        guardian: 'optional',
        bloodGroup: 'optional',
      },
      student: true,
    });
    expect(await missing(cookie)).toEqual([]);

    const saved = await call('PUT', '/api/me/profile', cookie, FULL);
    expect(saved.statusCode).toBe(200);
    expect(saved.json<View>().profile).toEqual({
      ...FULL,
      phone: '+919876543210',
      guardianPhone: '9876500000',
    });
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'after'])
        .where('entity_id', '=', person.id)
        .where('action', '=', 'profile.updated')
        .execute(),
    );
    expect(audit).toEqual([
      {
        action: 'profile.updated',
        after: {
          fields: [
            'gender',
            'phone',
            'guardianName',
            'guardianRelation',
            'guardianPhone',
            'bloodGroup',
          ],
        },
      },
    ]);
    expect(JSON.stringify(audit)).not.toMatch(/98765|Sunita|O\+/);
  });

  it('refuses a phone number that is not one, and a value outside the lists', async () => {
    const { cookie } = await studentIn(null);
    const bad = await call('PUT', '/api/me/profile', cookie, { ...EMPTY, phone: 'call me' });
    expect(bad.statusCode).toBe(400);
    expect(JSON.stringify(bad.json())).toContain('phone');
    const blood = await call('PUT', '/api/me/profile', cookie, { ...EMPTY, bloodGroup: 'Z+' });
    expect(blood.statusCode).toBe(400);
  });
});

describe('what the principal asks for', () => {
  it('asks a student for each required field, and staff only for what applies to them', async () => {
    await modes({ phone: 'required', guardian: 'required' });
    try {
      const learner = await studentIn(batchId);
      const teacher = await teacherOf(null);
      expect(await missing(learner.cookie)).toEqual(['phone', 'guardian']);
      expect(await missing(teacher.cookie)).toEqual(['phone']);
      const short = await call('PUT', '/api/me/profile', learner.cookie, {
        ...EMPTY,
        phone: '9876543210',
      });
      expect(short.statusCode).toBe(400);
      expect(short.json<{ issues: { path: string }[] }>().issues.map((i) => i.path)).toEqual([
        'guardianName',
        'guardianRelation',
        'guardianPhone',
      ]);
      expect((await call('PUT', '/api/me/profile', learner.cookie, FULL)).statusCode).toBe(200);
      expect(await missing(learner.cookie)).toEqual([]);
      // A professor is never asked for a guardian, and cannot store one.
      const own = await call('PUT', '/api/me/profile', teacher.cookie, {
        ...FULL,
        phone: '9000000000',
      });
      expect(own.json<View>().profile).toMatchObject({ phone: '9000000000', guardianName: null });
      expect(await missing(teacher.cookie)).toEqual([]);
    } finally {
      await modes({});
    }
  });

  it('hides a field everywhere and keeps what was given, untouched, until it is shown again', async () => {
    const learner = await studentIn(batchId);
    await call('PUT', '/api/me/profile', learner.cookie, FULL);
    await modes({ bloodGroup: 'hidden' });
    try {
      const view = (await call('GET', '/api/me/profile', learner.cookie)).json<View>();
      expect(view.modes.bloodGroup).toBe('hidden');
      expect(view.profile.bloodGroup).toBeNull();
      await call('PUT', '/api/me/profile', learner.cookie, { ...FULL, bloodGroup: 'AB-' });
    } finally {
      await modes({});
    }
    expect(
      (await call('GET', '/api/me/profile', learner.cookie)).json<View>().profile.bloodGroup,
    ).toBe('O+');
  });

  it('is the principal’s to set, and audited', async () => {
    const teacher = await teacherOf(null);
    const refused = await app.inject(a.host, {
      method: 'PUT',
      url: '/api/settings/profiles',
      cookie: teacher.cookie,
      payload: {
        gender: 'hidden',
        phone: 'optional',
        guardian: 'optional',
        bloodGroup: 'optional',
      },
    });
    expect(refused.statusCode).toBe(403);
    expect((await modes({ gender: 'hidden' })).json()).toMatchObject({ gender: 'hidden' });
    await modes({});
    const actions = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('action')
        .where('action', '=', 'settings.profiles_changed')
        .execute(),
    );
    expect(actions.length).toBeGreaterThanOrEqual(2);
  });
});

describe('someone else’s profile', () => {
  it('shows to the principal and to a professor who teaches the student, to no one else', async () => {
    const learner = await studentIn(batchId);
    await call('PUT', '/api/me/profile', learner.cookie, FULL);
    const url = `/api/people/${learner.person.id}/profile`;
    const principalView = (await call('GET', url, boss)).json<View>();
    expect(principalView.profile).toMatchObject({ phone: '+919876543210', bloodGroup: 'O+' });
    const teacher = await teacherOf(batchId);
    expect((await call('GET', url, teacher.cookie)).json<View>().profile.guardianName).toBe(
      'Sunita Synthetic',
    );
    const stranger = await teacherOf(null);
    expect((await call('GET', url, stranger.cookie)).statusCode).toBe(404);
    const classmate = await studentIn(batchId);
    expect((await call('GET', url, classmate.cookie)).statusCode).toBe(403);
    // Another college's principal finds no one there.
    const b = await newCollege();
    const theirs = await strongSession(app, b, await newPerson(b, 'principal'));
    const across = await app.inject(b.host, { method: 'GET', url, cookie: theirs });
    expect(across.statusCode).toBe(404);
  });
});
