// Changing a student's attendance phone (Kishan, 15 Dec 2026): asked from the new phone, answered
// by the principal or a professor of the student's batch, never by anyone else.
import { generateKeyPairSync } from 'node:crypto';
import { QUEUES, runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
let principal: Person;
let teacher: Person;
let teacherCookie: string;
let otherTeacher: string;
let batchId: string;

const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const phoneKey = () => {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({
    format: 'jwk',
  });
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
};
const inbox = (person: Person, type: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('notifications')
      .select(['title', 'body', 'link', 'read_at'])
      .where('user_id', '=', person.id)
      .where('type', '=', type)
      .execute(),
  );
const devices = (person: Person) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('user_devices')
      .select(['key_thumbprint', 'revoked_at'])
      .where('user_id', '=', person.id)
      .orderBy('bound_at')
      .execute(),
  );

/** A student of the batch with a phone set up, signed in. */
async function studentWithPhone() {
  const student = await newPerson(a, 'student');
  await call('POST', `/api/people/${student.id}/batch`, boss, { batchId });
  const { cookie } = await signIn(app, a, student);
  const bound = await call('POST', '/api/attendance/device', cookie, { publicKey: phoneKey() });
  expect(bound.statusCode).toBe(200);
  return { student, cookie };
}

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  principal = await newPerson(a, 'principal');
  boss = await strongSession(app, a, principal);
  teacher = await newPerson(a, 'professor');
  teacherCookie = await strongSession(app, a, teacher);
  otherTeacher = await strongSession(app, a, await newPerson(a, 'professor'));
  const programme = await call('POST', '/api/academic/programmes', boss, {
    name: 'Bachelor of Hotel Management',
    code: 'BHM',
    durationSemesters: 8,
  });
  const made = await call('POST', '/api/academic/batches', boss, {
    programmeId: programme.json<{ id: string }>().id,
    name: '2026 A',
    startYear: 2026,
    courseEndsOn: '2030-05-31',
  });
  batchId = made.json<{ id: string }>().id;
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: teacher.id });
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('a new attendance phone', () => {
  it('is asked for from the new phone; the principal and the batch’s professor hear, by push too', async () => {
    const { student, cookie } = await studentWithPhone();
    const sent = vi.spyOn(app.queue, 'send');
    const asked = await call('POST', '/api/attendance/device/change-request', cookie, {
      publicKey: phoneKey(),
    });
    expect(asked.statusCode).toBe(200);
    expect(sent).toHaveBeenCalledWith(
      QUEUES.push,
      { tenantId: a.id, notificationIds: [expect.any(String), expect.any(String)] },
      expect.anything(),
    );
    sent.mockRestore();
    const [told] = await inbox(teacher, 'device_change_requested');
    // Neither the pushed title nor the inbox entry names the student; it opens the request.
    expect(told?.title).toBe('A student asks to change their attendance phone');
    expect(told?.link).toMatch(/^\/phone-requests\//);
    expect(await inbox(principal, 'device_change_requested')).toHaveLength(1);
    const device = await call('GET', '/api/attendance/device', cookie);
    expect(
      device.json<{ requestedThumbprint: string | null }>().requestedThumbprint,
    ).not.toBeNull();
    // Another professor sees nothing and can answer nothing.
    expect((await call('GET', '/api/attendance/device/requests', otherTeacher)).json()).toEqual([]);
    const listed = (await call('GET', '/api/attendance/device/requests', teacherCookie)).json<
      { id: string; student: { id: string } }[]
    >();
    const request = listed.find((r) => r.student.id === student.id);
    expect(request).toBeDefined();
    expect(
      (await call('POST', `/api/attendance/device/requests/${request?.id}/approve`, otherTeacher))
        .statusCode,
    ).toBe(404);
  });

  it('once approved, releases the old phone and sets up the one that asked, in one step', async () => {
    const { student, cookie } = await studentWithPhone();
    const newPhone = phoneKey();
    await call('POST', '/api/attendance/device/change-request', cookie, { publicKey: newPhone });
    const request = (await call('GET', '/api/attendance/device/requests', teacherCookie))
      .json<{ id: string; student: { id: string } }[]>()
      .find((r) => r.student.id === student.id);
    const approved = await call(
      'POST',
      `/api/attendance/device/requests/${request?.id}/approve`,
      teacherCookie,
    );
    expect(approved.statusCode).toBe(200);
    const [old, current] = await devices(student);
    expect(old?.revoked_at).not.toBeNull();
    expect(current?.revoked_at).toBeNull();
    expect((await inbox(student, 'device_change_decided'))[0]?.title).toBe(
      'Your new phone is set up for attendance',
    );
    // The principal's notice is answered too.
    const told = await inbox(principal, 'device_change_requested');
    expect(told.find((n) => n.link === `/phone-requests/${request?.id}`)?.read_at).not.toBeNull();
    // Answered once only.
    expect(
      (await call('POST', `/api/attendance/device/requests/${request?.id}/approve`, boss))
        .statusCode,
    ).toBe(404);
  });

  it('declined, keeps the old phone and tells the student why', async () => {
    const { student, cookie } = await studentWithPhone();
    await call('POST', '/api/attendance/device/change-request', cookie, { publicKey: phoneKey() });
    const request = (await call('GET', '/api/attendance/device/requests', boss))
      .json<{ id: string; student: { id: string } }[]>()
      .find((r) => r.student.id === student.id);
    const declined = await call(
      'POST',
      `/api/attendance/device/requests/${request?.id}/decline`,
      boss,
      { reason: 'Come to the office first.' },
    );
    expect(declined.statusCode).toBe(200);
    expect((await devices(student)).filter((d) => d.revoked_at === null)).toHaveLength(1);
    expect((await inbox(student, 'device_change_decided'))[0]?.body).toContain(
      'Come to the office first.',
    );
  });

  it('closes an open request when staff release the phone and the student sets up the new one', async () => {
    const { student, cookie } = await studentWithPhone();
    const newPhone = phoneKey();
    await call('POST', '/api/attendance/device/change-request', cookie, { publicKey: newPhone });
    const request = (await call('GET', '/api/attendance/device/requests', teacherCookie))
      .json<{ id: string; student: { id: string } }[]>()
      .find((r) => r.student.id === student.id);
    expect(
      (
        await call('POST', `/api/people/${student.id}/device/release`, teacherCookie, {
          reason: 'Lost in the kitchen',
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await call('POST', '/api/attendance/device', cookie, { publicKey: newPhone })).statusCode,
    ).toBe(200);
    // Nothing left to answer, and no one told "declined".
    const waiting = (await call('GET', '/api/attendance/device/requests', teacherCookie)).json<
      { id: string }[]
    >();
    expect(waiting.some((r) => r.id === request?.id)).toBe(false);
    expect(
      (await call('POST', `/api/attendance/device/requests/${request?.id}/decline`, boss, {}))
        .statusCode,
    ).toBe(404);
    expect(await inbox(student, 'device_change_decided')).toEqual([]);
    const told = await inbox(teacher, 'device_change_requested');
    expect(told.find((n) => n.link === `/phone-requests/${request?.id}`)?.read_at).not.toBeNull();
  });

  it('refuses a phone already set up for another student, and a student with no phone', async () => {
    const first = await studentWithPhone();
    const firstPhone = phoneKey();
    const second = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, second);
    await call('POST', '/api/attendance/device', cookie, { publicKey: firstPhone });
    const taken = await call('POST', '/api/attendance/device/change-request', first.cookie, {
      publicKey: firstPhone,
    });
    expect(taken.statusCode).toBe(409);
    const fresh = await newPerson(a, 'student');
    const none = await call(
      'POST',
      '/api/attendance/device/change-request',
      (await signIn(app, a, fresh)).cookie,
      { publicKey: phoneKey() },
    );
    expect(none.json<{ error: string }>().error).toBe('not_bound');
  });
});

const askNewPhone = (c: string) =>
  call('POST', '/api/attendance/device/change-request', c, { publicKey: phoneKey() });

describe('phone requests over and over (audit A88)', () => {
  it('counts a student’s requests however often they sign in, and answers the notices of replaced ones', async () => {
    const { student, cookie } = await studentWithPhone();
    for (let i = 0; i < 5; i++) expect((await askNewPhone(cookie)).statusCode).toBe(200);
    const again = (await signIn(app, a, student)).cookie;
    expect((await askNewPhone(again)).statusCode).toBe(429);
    // Only the newest request is still waiting in the professor's inbox.
    const ids = await runWithTenant(a.id, () =>
      db
        .selectFrom('device_change_requests')
        .select('id')
        .where('user_id', '=', student.id)
        .execute(),
    );
    const links = new Set(ids.map((r) => `/phone-requests/${r.id}`));
    const unread = (await inbox(teacher, 'device_change_requested')).filter(
      (n) => n.link !== null && links.has(n.link) && n.read_at === null,
    );
    expect(unread).toHaveLength(1);
  });
});
