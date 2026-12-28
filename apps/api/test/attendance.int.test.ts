// Attendance (J6): the rotating code, the student's one phone, the live roster, corrections, and the
// options: a recent fingerprint or face check, the location check that keeps only inside or outside,
// and the selfie for students who consent.
import { createHash, randomBytes } from 'node:crypto';
import { runWithTenant, seal, sql } from '@praxis/db';
import { attendanceCode, fromBase64url, stepAt } from '@praxis/shared';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { todayIn } from '../src/modules/sessions.ts';
import {
  closeDbs,
  db,
  newCollege,
  testZone,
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
let teacher: string;
let otherTeacher: string;
let pupil: string;
let classmate: string;
let outsider: string;
let student: Person;
let peer: Person;
let batchId = '';
let dish = '';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const call = (method: Method, url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');
const msAgo = (ms: number) => new Date(Date.now() - ms);
// Long before any practical here, whatever the database's own date (the roster is by the day, A26).
const JOINED = '2026-01-01';

/** A phone: an ECDSA P-256 key, as the app makes it with Web Crypto. */
async function phone() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const publicKey = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
  const thumbprint = createHash('sha256')
    .update(JSON.stringify({ crv: 'P-256', kty: 'EC', x: jwk.x, y: jwk.y }))
    .digest('base64url');
  const sign = async (text: string) =>
    Buffer.from(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        keys.privateKey,
        new TextEncoder().encode(text),
      ),
    ).toString('base64url');
  return { publicKey, thumbprint, sign };
}
type Phone = Awaited<ReturnType<typeof phone>>;

async function session(kind = 'kitchen_lab', batch = batchId): Promise<string> {
  return (
    await call('POST', '/api/sessions', boss, {
      kind,
      batchId: batch,
      scheduledOn: todayIn(ZONE),
      startTime: '08:00',
      dishIds: kind === 'kitchen_lab' ? [dish] : [],
    })
  ).json<{ id: string }>().id;
}

async function open(sessionId: string, cookie = teacher) {
  const response = await call('POST', `/api/sessions/${sessionId}/attendance/window`, cookie);
  return { response, window: response.json<{ id: string; secret: string; stepSeconds: number }>() };
}

async function codeNow(window: { id: string; secret: string }, stepsBack = 0) {
  return attendanceCode(fromBase64url(window.secret), window.id, stepAt(Date.now()) - stepsBack);
}

async function scan(cookie: string, device: Phone, code: string, extra: object = {}) {
  const signedAt = Date.now();
  return call('POST', '/api/attendance/scan', cookie, {
    code,
    thumbprint: device.thumbprint,
    signature: await device.sign(`${code}|${signedAt}`),
    signedAt,
    ...extra,
  });
}

/** A scan of a lab's poster: signed at the moment the server gives (ADR-0027). */
async function scanPoster(cookie: string, device: Phone, code: string) {
  const { at, proof } = (await call('GET', '/api/attendance/challenge', cookie)).json<{
    at: number;
    proof: string;
  }>();
  return call('POST', '/api/attendance/scan', cookie, {
    code,
    thumbprint: device.thumbprint,
    signature: await device.sign(`${code}|${at}`),
    signedAt: at,
    challenge: proof,
  });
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
const clear = (...keys: string[]) =>
  runWithTenant(a.id, () => db.deleteFrom('tenant_settings').where('key', 'in', keys).execute());

/** A student's sessions, as a strong check or a passkey sign-in left them (audit A31). */
const stamp = (person: Person, set: { last_strong_auth_at: Date; last_passkey_auth_at?: Date }) =>
  runWithTenant(a.id, () =>
    db.updateTable('auth_sessions').set(set).where('user_id', '=', person.id).execute(),
  );

let mine: Phone;
let theirs: Phone;

/** A new student of the class, signed in, with a phone set up. */
async function freshStudent() {
  const person = await newPerson(a, 'student');
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values({ batch_id: batchId, user_id: person.id, member_kind: 'student', joined_on: JOINED })
      .execute(),
  );
  const cookie = (await signIn(app, a, person)).cookie;
  const device = await phone();
  await call('POST', '/api/attendance/device', cookie, { publicKey: device.publicKey });
  return { person, cookie, device };
}

const ZONE = testZone();

beforeAll(async () => {
  app = await startApp();
  a = await newCollege(ZONE);
  const [principal, prof, other, me, them, stranger] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
  ]);
  student = me;
  peer = them;
  [boss, teacher, otherTeacher] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, prof),
    strongSession(app, a, other),
  ]);
  [pupil, classmate, outsider] = await Promise.all([
    signIn(app, a, me).then((s) => s.cookie),
    signIn(app, a, them).then((s) => s.cookie),
    signIn(app, a, stranger).then((s) => s.cookie),
  ]);
  dish = (
    await call('POST', '/api/catalogue/dishes', boss, {
      code: `A-${tag()}`,
      name: `Upma ${tag()}`,
      basePax: 4,
      lines: [],
    })
  ).json<{ id: string }>().id;
  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: 'Hotel management',
      code: `P-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  const batch = async (name: string) =>
    (
      await call('POST', '/api/academic/batches', boss, {
        programmeId,
        name,
        startYear: 2026,
        courseEndsOn: '2029-05-31',
      })
    ).json<{ id: string }>().id;
  batchId = await batch('A');
  const otherBatch = await batch('B');
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: prof.id });
  await call('POST', `/api/academic/batches/${otherBatch}/faculty`, boss, { userId: other.id });
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values([
        { batch_id: batchId, user_id: me.id, member_kind: 'student', joined_on: JOINED },
        { batch_id: batchId, user_id: them.id, member_kind: 'student', joined_on: JOINED },
        { batch_id: otherBatch, user_id: stranger.id, member_kind: 'student', joined_on: JOINED },
      ])
      .execute(),
  );
  mine = await phone();
  theirs = await phone();
  for (const [cookie, device] of [
    [pupil, mine],
    [classmate, theirs],
  ] as const) {
    const bound = await call('POST', '/api/attendance/device', cookie, {
      publicKey: device.publicKey,
    });
    if (bound.statusCode !== 200) throw new Error(`phone not set up: ${bound.body}`);
  }
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('J6: attendance', () => {
  it('opens one window per session with a code that changes every 5 seconds (J6.1)', async () => {
    const sessionId = await session();
    const first = await open(sessionId);
    expect(first.response.statusCode).toBe(200);
    expect(first.window.stepSeconds).toBe(5);
    // Opening again gives the same window back.
    expect((await open(sessionId)).window.id).toBe(first.window.id);
    // Only the batch's professors and the principal.
    expect((await open(sessionId, otherTeacher)).response.statusCode).toBe(404);
    expect((await open(sessionId, pupil)).response.statusCode).toBe(403);
    expect((await open(sessionId, boss)).response.statusCode).toBe(200);
  });

  it('takes no attendance for a cancelled session: no window opens, and one open stops (found 6 Dec 2026)', async () => {
    const someone = await freshStudent();
    const sessionId = await session();
    const { window } = await open(sessionId);
    const code = (await codeNow(window)).qr;
    expect((await call('POST', `/api/sessions/${sessionId}/cancel`, teacher)).statusCode).toBe(200);
    // The window that was open takes no more scans, and no new one opens.
    expect((await scan(someone.cookie, someone.device, code)).json<{ error: string }>().error).toBe(
      'bad_code',
    );
    expect((await open(sessionId)).response.statusCode).toBe(404);
    expect((await open(sessionId, boss)).response.statusCode).toBe(404);
  });

  it('keeps at most 4 live rosters open per person: a fifth ends the oldest (audit A39)', async () => {
    const sessionId = await session();
    const { window } = await open(sessionId);
    const url = `/api/attendance/windows/${window.id}/stream`;
    const first = call('GET', url, teacher);
    await pause(300);
    const later = [];
    for (let i = 0; i < 4; i++) {
      later.push(call('GET', url, teacher));
      await pause(100);
    }
    const oldest = await Promise.race([
      first.then((r) => r.body),
      pause(5_000).then(() => 'still open'),
    ]);
    expect(oldest).not.toBe('still open');
    expect(oldest).not.toContain('event: closed');
    await call('POST', `/api/attendance/windows/${window.id}/close`, teacher);
    for (const stream of later) expect((await stream).body).toContain('event: closed');
  });

  it('marks a student present from their phone; the roster shows it live (J6.2)', async () => {
    const sessionId = await session();
    const { window } = await open(sessionId);
    // The live roster runs until the window closes.
    const stream = call('GET', `/api/attendance/windows/${window.id}/stream`, teacher);
    const scanned = await scan(pupil, mine, (await codeNow(window)).qr);
    expect(scanned.statusCode).toBe(200);
    expect(scanned.json()).toMatchObject({ status: 'present', already: false });
    expect(scanned.json<{ flags: string[] }>().flags).not.toContain('typed_code');
    // The typed digits work as well as the QR code, flagged: six digits are easy to pass on
    // (review, 6 Dec 2026).
    const typed = await scan(classmate, theirs, (await codeNow(window)).typed);
    expect(typed.statusCode).toBe(200);
    expect(typed.json<{ flags: string[] }>().flags).toContain('typed_code');
    await new Promise((done) => setTimeout(done, 2500));
    await call('POST', `/api/attendance/windows/${window.id}/close`, teacher);
    const events = (await stream).body;
    expect(events).toContain('event: roster');
    expect(events).toContain(student.id);
    expect(events).toContain(peer.id);
    expect(events).toContain('event: closed');
    const roster = (await call('GET', `/api/sessions/${sessionId}/attendance`, teacher)).json<{
      students: { id: string }[];
      entries: { studentId: string; status: string; method: string }[];
    }>();
    expect(roster.students.map((s) => s.id)).toEqual(expect.arrayContaining([student.id, peer.id]));
    expect(roster.entries.find((e) => e.studentId === student.id)).toMatchObject({
      status: 'present',
      method: 'scan',
    });
  });

  it('refuses a code over 10 seconds old or from another window; a second scan changes nothing (J6.3)', async () => {
    const sessionId = await session();
    const { window } = await open(sessionId);
    const other = (await open(await session())).window;
    const old = await scan(pupil, mine, (await codeNow(window, 3)).qr);
    expect(old.json<{ error: string }>().error).toBe('bad_code');
    const wrongWindow = await codeNow(other);
    const swapped = `${window.id}.${wrongWindow.qr.split('.').slice(1).join('.')}`;
    expect((await scan(pupil, mine, swapped)).json<{ error: string }>().error).toBe('bad_code');
    const first = (await scan(pupil, mine, (await codeNow(window)).qr)).json<{
      markedAt: string;
    }>();
    const again = (await scan(pupil, mine, (await codeNow(window)).qr)).json<{
      markedAt: string;
      already: boolean;
    }>();
    expect(again).toMatchObject({ already: true, markedAt: first.markedAt });
  });

  it('refuses an unset phone, a second phone, and a phone set up for another student (J6.4)', async () => {
    const sessionId = await session();
    const { window } = await open(sessionId);
    const second = await phone();
    // The classmate's phone, used for this student: refused by name.
    expect(
      (await scan(pupil, theirs, (await codeNow(window)).qr)).json<{ error: string }>().error,
    ).toBe('device_taken');
    // A second phone of the student's own: refused, and it cannot be set up while the first is.
    expect(
      (await scan(pupil, second, (await codeNow(window)).qr)).json<{ error: string }>().error,
    ).toBe('wrong_device');
    expect(
      (await call('POST', '/api/attendance/device', pupil, { publicKey: second.publicKey })).json<{
        error: string;
      }>().error,
    ).toBe('already_bound');
    // Someone else's phone cannot be set up for this student either.
    expect(
      (await call('POST', '/api/attendance/device', pupil, { publicKey: theirs.publicKey })).json<{
        error: string;
      }>().error,
    ).toBe('already_bound');
    // A student who never set up a phone.
    const stranger = await phone();
    const lateSession = await session('kitchen_lab');
    const lateWindow = (await open(lateSession)).window;
    await call('POST', `/api/people/${peer.id}/device/release`, teacher, { reason: 'Lost phone' });
    expect(
      (await scan(classmate, stranger, (await codeNow(lateWindow)).qr)).json<{ error: string }>()
        .error,
    ).toBe('no_device');
    // Set up again after the release: marked, with the recent change flagged.
    await call('POST', '/api/attendance/device', classmate, { publicKey: stranger.publicKey });
    const marked = await scan(classmate, stranger, (await codeNow(lateWindow)).qr);
    expect(marked.json<{ flags: string[] }>().flags).toContain('device_rebound');
    theirs = stranger;
    // A student of another class: refused.
    const outsiderPhone = await phone();
    await call('POST', '/api/attendance/device', outsider, { publicKey: outsiderPhone.publicKey });
    expect(
      (await scan(outsider, outsiderPhone, (await codeNow(window)).qr)).json<{ error: string }>()
        .error,
    ).toBe('not_in_class');
  });

  it('refuses a scan its phone did not sign: another key, or another code (ASVS V11.6.1)', async () => {
    const someone = await freshStudent();
    const sessionId = await session();
    const { window } = await open(sessionId);
    const code = (await codeNow(window)).qr;
    const forger = await phone();
    const signedAt = Date.now();
    // The right phone's thumbprint (it is no secret), signed by another key.
    const forged = await call('POST', '/api/attendance/scan', someone.cookie, {
      code,
      thumbprint: someone.device.thumbprint,
      signature: await forger.sign(`${code}|${signedAt}`),
      signedAt,
    });
    expect(forged.statusCode).toBe(400);
    expect(forged.json<{ error: string }>().error).toBe('bad_signature');
    // The phone's own signature, but over another code: not this scan's.
    const reused = await call('POST', '/api/attendance/scan', someone.cookie, {
      code,
      thumbprint: someone.device.thumbprint,
      signature: await someone.device.sign(`another-code|${signedAt}`),
      signedAt,
    });
    expect(reused.json<{ error: string }>().error).toBe('bad_signature');
    // Neither marked them present; their phone's own scan still can.
    const marked = () =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('attendance_entries')
          .select('id')
          .where('session_id', '=', sessionId)
          .where('student_id', '=', someone.person.id)
          .execute(),
      );
    expect(await marked()).toHaveLength(0);
    expect((await scan(someone.cookie, someone.device, code)).statusCode).toBe(200);
    expect(await marked()).toHaveLength(1);
  });

  it('answers two opens at once with one window, and a correction racing a scan without an error (review, 6 Dec 2026)', async () => {
    for (let round = 0; round < 3; round += 1) {
      const sessionId = await session();
      const [first, second] = await Promise.all([open(sessionId), open(sessionId)]);
      expect(first.response.statusCode).toBe(200);
      expect(second.response.statusCode).toBe(200);
      expect(second.window.id).toBe(first.window.id);
      const someone = await freshStudent();
      const [scanned, corrected] = await Promise.all([
        scan(someone.cookie, someone.device, (await codeNow(first.window)).qr),
        call('PUT', `/api/sessions/${sessionId}/attendance/${someone.person.id}`, teacher, {
          status: 'excused',
          reason: 'At the sports meet',
        }),
      ]);
      expect(scanned.statusCode).toBe(200);
      expect(corrected.statusCode).toBe(200);
      // Whichever came first, the correction stands.
      expect(corrected.json()).toMatchObject({ status: 'excused' });
    }
  });

  it('refuses scans once the professor closes the window (J6.5)', async () => {
    const { window } = await open(await session());
    const code = (await codeNow(window)).qr;
    await call('POST', `/api/attendance/windows/${window.id}/close`, teacher);
    expect((await scan(pupil, mine, code)).json<{ error: string }>().error).toBe('closed');
  });

  it('takes a correction by hand with a reason, audited and in the history (J6.6)', async () => {
    const sessionId = await session();
    const { window } = await open(sessionId);
    await scan(pupil, mine, (await codeNow(window)).qr);
    expect(
      (
        await call('PUT', `/api/sessions/${sessionId}/attendance/${student.id}`, teacher, {
          status: 'absent',
        })
      ).statusCode,
    ).toBe(400);
    const corrected = await call(
      'PUT',
      `/api/sessions/${sessionId}/attendance/${student.id}`,
      teacher,
      {
        status: 'absent',
        reason: 'Left before the lab began',
      },
    );
    expect(corrected.json()).toMatchObject({
      status: 'absent',
      correctionReason: 'Left before the lab began',
    });
    const entryId = corrected.json<{ id: string }>().id;
    const history = (
      await call('GET', `/api/attendance/entries/${entryId}/history`, teacher)
    ).json<{
      history: { from: string | null; to: string; reason: string | null }[];
    }>().history;
    expect(history).toEqual([
      expect.objectContaining({ from: null, to: 'present', reason: null }),
      expect.objectContaining({
        from: 'present',
        to: 'absent',
        reason: 'Left before the lab began',
      }),
    ]);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['before', 'after'])
        .where('action', '=', 'attendance.corrected')
        .where('entity_id', '=', entryId)
        .executeTakeFirstOrThrow(),
    );
    expect(audit).toMatchObject({ before: { status: 'present' }, after: { status: 'absent' } });
    // A student marked by hand who never scanned.
    const manual = await call('PUT', `/api/sessions/${sessionId}/attendance/${peer.id}`, teacher, {
      status: 'excused',
      reason: 'Medical note',
    });
    expect(manual.json()).toMatchObject({ status: 'excused', method: 'manual' });
    // Only for the class's students, and only by its professors.
    expect(
      (
        await call('PUT', `/api/sessions/${sessionId}/attendance/${student.id}`, otherTeacher, {
          status: 'present',
          reason: 'x y z',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('lists and corrects the students in the class on the practical’s day, not today (audit A26)', async () => {
    const sessionId = await session();
    const today = todayIn(ZONE);
    const day = (n: number) =>
      new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
    // The practical was three days ago.
    await runWithTenant(a.id, () =>
      db
        .updateTable('activity_sessions')
        .set((eb) => ({
          scheduled_on: day(-3),
          starts_at: sql<Date>`${eb.ref('starts_at')} - interval '3 days'`,
        }))
        .where('id', '=', sessionId)
        .execute(),
    );
    const [moved, newcomer] = await Promise.all([newPerson(a, 'student'), newPerson(a, 'student')]);
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values([
          // In the class then, moved out yesterday.
          {
            batch_id: batchId,
            user_id: moved.id,
            member_kind: 'student',
            joined_on: day(-30),
            left_on: day(-1),
          },
          // Joined today: not in the class that day.
          { batch_id: batchId, user_id: newcomer.id, member_kind: 'student', joined_on: today },
        ])
        .execute(),
    );
    const roster = (await call('GET', `/api/sessions/${sessionId}/attendance`, teacher)).json<{
      students: { id: string }[];
    }>();
    const ids = roster.students.map((s) => s.id);
    expect(ids).toContain(moved.id);
    expect(ids).not.toContain(newcomer.id);
    const fix = (id: string) =>
      call('PUT', `/api/sessions/${sessionId}/attendance/${id}`, teacher, {
        status: 'excused',
        reason: 'Phone failed that day',
      });
    expect((await fix(moved.id)).json()).toMatchObject({ status: 'excused' });
    expect((await fix(newcomer.id)).statusCode).toBe(404);
  });

  it('keeps a student marked this morning on the roster when they move batch the same day', async () => {
    const sessionId = await session();
    const [marked, unmarked] = await Promise.all([
      newPerson(a, 'student'),
      newPerson(a, 'student'),
    ]);
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values(
          [marked, unmarked].map((p) => ({
            batch_id: batchId,
            user_id: p.id,
            member_kind: 'student' as const,
            joined_on: todayIn(ZONE),
          })),
        )
        .execute(),
    );
    const fix = (id: string, status: string) =>
      call('PUT', `/api/sessions/${sessionId}/attendance/${id}`, teacher, {
        status,
        reason: 'Phone failed that day',
      });
    expect((await fix(marked.id, 'present')).statusCode).toBe(200);
    await runWithTenant(a.id, () =>
      db
        .updateTable('batch_members')
        .set({ left_on: todayIn(ZONE) })
        .where('user_id', 'in', [marked.id, unmarked.id])
        .execute(),
    );
    const ids = (await call('GET', `/api/sessions/${sessionId}/attendance`, teacher))
      .json<{ students: { id: string }[] }>()
      .students.map((s) => s.id);
    expect(ids).toContain(marked.id);
    expect(ids).not.toContain(unmarked.id);
    expect((await fix(marked.id, 'late')).statusCode).toBe(200);
    expect((await fix(unmarked.id, 'late')).statusCode).toBe(404);
  });

  it('takes a selfie only from a student who consents; others are marked and flagged (J6.7)', async () => {
    await setting('attendance.selfie', true);
    try {
      const sessionId = await session();
      const { window } = await open(sessionId);
      const selfie = (
        await sharp({ create: { width: 480, height: 640, channels: 3, background: '#a76' } })
          .jpeg()
          .toBuffer()
      ).toString('base64');
      // No consent: marked without a selfie, flagged, and nothing kept.
      const without = await scan(pupil, mine, (await codeNow(window)).qr, { selfie });
      expect(without.json<{ flags: string[] }>().flags).toContain('no_selfie_consent');
      // With consent: the selfie is kept, for 7 days.
      await call('POST', '/api/me/privacy/consents', classmate, {
        purpose: 'selfie_attendance',
        on: true,
      });
      const withConsent = await scan(classmate, theirs, (await codeNow(window)).qr, { selfie });
      expect(withConsent.json<{ flags: string[] }>().flags).not.toContain('no_selfie_consent');
      const entries = (await call('GET', `/api/sessions/${sessionId}/attendance`, teacher)).json<{
        entries: { studentId: string; hasSelfie: boolean }[];
      }>().entries;
      expect(entries.find((e) => e.studentId === student.id)?.hasSelfie).toBe(false);
      expect(entries.find((e) => e.studentId === peer.id)?.hasSelfie).toBe(true);
      const kept = await runWithTenant(a.id, () =>
        db
          .selectFrom('media')
          .select(['kind', 'delete_after'])
          .where('kind', '=', 'selfie')
          .where('owner_user_id', '=', peer.id)
          .executeTakeFirstOrThrow(),
      );
      expect(kept.delete_after?.getTime()).toBeLessThanOrEqual(Date.now() + 7 * 86_400_000);
      // The class's professor sees it, never cached, and the view is audited; no one else does.
      const entryId = (await call('GET', `/api/sessions/${sessionId}/attendance`, teacher))
        .json<{ entries: { id: string; studentId: string }[] }>()
        .entries.find((e) => e.studentId === peer.id)?.id;
      const seen = await call('GET', `/api/attendance/entries/${entryId}/selfie`, teacher);
      expect(seen.statusCode).toBe(200);
      expect(seen.headers['content-type']).toBe('image/jpeg');
      expect(seen.headers['cache-control']).toBe('private, no-store');
      expect(
        (await call('GET', `/api/attendance/entries/${entryId}/selfie`, otherTeacher)).statusCode,
      ).toBe(404);
      expect(
        (await call('GET', `/api/attendance/entries/${entryId}/selfie`, classmate)).statusCode,
      ).toBe(403);
      const viewed = await runWithTenant(a.id, () =>
        db
          .selectFrom('audit_log')
          .select('action')
          .where('action', '=', 'attendance.selfie_viewed')
          .where('entity_id', '=', entryId ?? '')
          .execute(),
      );
      expect(viewed).toHaveLength(1);
      // Consent withdrawn: the photo is hidden at once and due for deletion (PRIVACY.md section 2).
      await call('POST', '/api/me/privacy/consents', classmate, {
        purpose: 'selfie_attendance',
        on: false,
      });
      expect(
        (await call('GET', `/api/attendance/entries/${entryId}/selfie`, teacher)).statusCode,
      ).toBe(404);
      const expired = await runWithTenant(a.id, () =>
        db
          .selectFrom('media')
          .select('delete_after')
          .where('kind', '=', 'selfie')
          .where('owner_user_id', '=', peer.id)
          .executeTakeFirstOrThrow(),
      );
      expect(expired.delete_after?.getTime()).toBeLessThanOrEqual(Date.now());
      // A photo that cannot be read: still marked, flagged for the professor.
      const broken = await freshStudent();
      await call('POST', '/api/me/privacy/consents', broken.cookie, {
        purpose: 'selfie_attendance',
        on: true,
      });
      const unreadable = await scan(broken.cookie, broken.device, (await codeNow(window)).qr, {
        selfie: Buffer.from('not a photo').toString('base64'),
      });
      expect(unreadable.json()).toMatchObject({
        status: 'present',
        flags: ['not_verified', 'no_selfie'],
      });
    } finally {
      await clear('attendance.selfie');
      await call('POST', '/api/me/privacy/consents', classmate, {
        purpose: 'selfie_attendance',
        on: false,
      });
    }
  });

  it('keeps only inside, outside or unknown for the location, never coordinates (J6.8)', async () => {
    await setting('attendance.location', true);
    await setting('attendance.latitude', 15.8497);
    await setting('attendance.longitude', 74.4977);
    await setting('attendance.radius_m', 200);
    try {
      // Fresh students: each has their own scan limit (10 a minute).
      const [without, consenting] = await Promise.all([freshStudent(), freshStudent()]);
      const sessionId = await session();
      const { window } = await open(sessionId);
      // No consent: unknown, whatever the phone sent.
      const near = { latitude: 15.8498, longitude: 74.4978, accuracy: 20 };
      const unknown = await scan(without.cookie, without.device, (await codeNow(window)).qr, {
        location: near,
      });
      expect(unknown.json<{ flags: string[] }>().flags).toContain('location_unknown');
      // With consent: inside, or outside 2 km away.
      await call('POST', '/api/me/privacy/consents', consenting.cookie, {
        purpose: 'location_check',
        on: true,
      });
      const inside = await scan(consenting.cookie, consenting.device, (await codeNow(window)).qr, {
        location: near,
      });
      expect(inside.json<{ flags: string[] }>().flags).not.toContain('location_outside');
      const other = await session();
      const otherWindow = (await open(other)).window;
      const far = await scan(
        consenting.cookie,
        consenting.device,
        (await codeNow(otherWindow)).qr,
        { location: { latitude: 15.8677, longitude: 74.4977, accuracy: 20 } },
      );
      expect(far.json<{ flags: string[] }>().flags).toContain('location_outside');
      const rows = await runWithTenant(a.id, () =>
        db
          .selectFrom('attendance_entries')
          .selectAll()
          .where('session_id', 'in', [sessionId, other])
          .execute(),
      );
      expect(
        rows.map((r) => r.location_result ?? '').toSorted((x, y) => x.localeCompare(y)),
      ).toEqual(['inside', 'outside', 'unknown']);
      // A time such as "…:15.862Z" is not a place (it failed CI once, 14 Dec 2026): leave the
      // times out, then no coordinate may be anywhere.
      const kept = JSON.stringify(rows).replaceAll(/"\d{4}-\d{2}-\d{2}T[\d:.]+Z"/g, '""');
      expect(kept).not.toMatch(/15\.84|74\.49|15\.86/);
    } finally {
      await clear(
        'attendance.location',
        'attendance.latitude',
        'attendance.longitude',
        'attendance.radius_m',
      );
    }
  });

  it('works for an outside-activity session (J6.9)', async () => {
    const someone = await freshStudent();
    const sessionId = await session('outside_activity');
    const { window } = await open(sessionId);
    expect(
      (await scan(someone.cookie, someone.device, (await codeNow(window)).qr)).json(),
    ).toMatchObject({ status: 'present' });
  });

  it('keeps the window secret encrypted, and clears it once the window runs out', async () => {
    const sessionId = await session();
    const { window } = await open(sessionId);
    const row = () =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('attendance_windows')
          .select(['secret_encrypted', 'closed_at'])
          .where('id', '=', window.id)
          .executeTakeFirstOrThrow(),
      );
    const stored = (await row()).secret_encrypted;
    expect(stored).toHaveLength(60);
    expect(stored?.includes(Buffer.from(window.secret, 'base64url'))).toBe(false);
    // Past its time: the next look at attendance closes it and drops the secret.
    await runWithTenant(a.id, () =>
      db
        .updateTable('attendance_windows')
        .set({
          opened_at: new Date(Date.now() - 120_000),
          closes_at: new Date(Date.now() - 60_000),
        })
        .where('id', '=', window.id)
        .execute(),
    );
    const roster = await call('GET', `/api/sessions/${sessionId}/attendance`, teacher);
    expect(roster.json<{ window: unknown }>().window).toBeNull();
    expect(await row()).toMatchObject({ secret_encrypted: null, closed_at: expect.any(Date) });
  });

  it('closes a window whose secret no longer opens (a rotated key), and carries on', async () => {
    const sessionId = await session();
    const stuck = (await open(sessionId)).window;
    const other = (await open(await session())).window;
    // As if DATA_ENCRYPTION_KEY changed while the window was open.
    await runWithTenant(a.id, () =>
      db
        .updateTable('attendance_windows')
        .set({ secret_encrypted: seal(randomBytes(32), stuck.id, randomBytes(32)) })
        .where('id', '=', stuck.id)
        .execute(),
    );
    // Typed digits for another window of the class still work.
    const someone = await freshStudent();
    const typed = await scan(someone.cookie, someone.device, (await codeNow(other)).typed);
    expect(typed.json()).toMatchObject({ status: 'present' });
    // The roster loads, without the window; opening again makes a new one.
    const roster = await call('GET', `/api/sessions/${sessionId}/attendance`, teacher);
    expect(roster.statusCode).toBe(200);
    expect(roster.json<{ window: unknown }>().window).toBeNull();
    const reopened = await open(sessionId);
    expect(reopened.response.statusCode).toBe(200);
    expect(reopened.window.id).not.toBe(stuck.id);
  });

  it('trusts the server clock, not the phone’s', async () => {
    const someone = await freshStudent();
    const { window } = await open(await session());
    const code = (await codeNow(window)).qr;
    const signedAt = Date.now() - 3_600_000;
    const scanned = await call('POST', '/api/attendance/scan', someone.cookie, {
      code,
      thumbprint: someone.device.thumbprint,
      signature: await someone.device.sign(`${code}|${signedAt}`),
      signedAt,
    });
    expect(scanned.json()).toMatchObject({ status: 'present' });
  });

  it('limits scans to 10 a minute per student, however many times they sign in', async () => {
    const someone = await freshStudent();
    const again = (await signIn(app, a, someone.person)).cookie;
    for (let i = 0; i < 10; i += 1)
      expect((await scan(someone.cookie, someone.device, '000000')).statusCode).toBe(400);
    const eleventh = await scan(again, someone.device, '000000');
    expect(eleventh.statusCode).toBe(429);
    expect(eleventh.json<{ error: string }>().error).toBe('too_many');
  });

  it('flags a scan without a recent fingerprint or face check', async () => {
    const someone = await freshStudent();
    const { window } = await open(await session());
    // Signed in with a password only: marked, flagged.
    const flagged = await scan(someone.cookie, someone.device, (await codeNow(window)).qr);
    expect(flagged.json<{ flags: string[] }>().flags).toContain('not_verified');
  });

  it('counts only a passkey sign-in as the fingerprint or face check, never registering one (audit A31)', async () => {
    // Registering a passkey marks the session's strong check, but not a passkey sign-in.
    const registered = await freshStudent();
    await stamp(registered.person, { last_strong_auth_at: new Date() });
    expect(
      (await call('GET', '/api/attendance/device', registered.cookie)).json<{
        verifiedRecently: boolean;
      }>().verifiedRecently,
    ).toBe(false);
    const { window } = await open(await session());
    const flagged = await scan(registered.cookie, registered.device, (await codeNow(window)).qr);
    expect(flagged.json<{ flags: string[] }>().flags).toContain('not_verified');
    // Signed in with the passkey: verified, not flagged.
    const signedIn = await freshStudent();
    await stamp(signedIn.person, {
      last_strong_auth_at: new Date(),
      last_passkey_auth_at: new Date(),
    });
    const verified = await scan(signedIn.cookie, signedIn.device, (await codeNow(window)).qr);
    expect(verified.json<{ flags: string[] }>().flags).not.toContain('not_verified');
  });

  it('marks on the roster a phone set up in the last 14 days, with its date (audit A31)', async () => {
    const recent = await freshStudent();
    const settled = await freshStudent();
    await runWithTenant(a.id, () =>
      db
        .updateTable('user_devices')
        .set({ bound_at: msAgo(20 * 86_400_000) })
        .where('user_id', '=', settled.person.id)
        .execute(),
    );
    const roster = (
      await call('GET', `/api/sessions/${await session()}/attendance`, teacher)
    ).json<{ students: { id: string; newDeviceSince: string | null }[] }>();
    const of = (id: string) => roster.students.find((s) => s.id === id)?.newDeviceSince;
    expect(of(recent.person.id)).toEqual(expect.any(String));
    expect(of(settled.person.id)).toBeNull();
  });
});

describe('the principal’s attendance settings', () => {
  const defaults = {
    windowMinutes: 10,
    // A test college opens attendance by hand only (helpers.ts).
    autoMinutes: 0,
    userVerification: true,
    location: false,
    latitude: 0,
    longitude: 0,
    radiusM: 0,
    selfie: false,
  };

  it('reads and changes them, audited; a professor cannot; the location check needs a place', async () => {
    await clear(
      'attendance.window_minutes',
      'attendance.user_verification',
      'attendance.location',
      'attendance.latitude',
      'attendance.longitude',
      'attendance.radius_m',
      'attendance.selfie',
    );
    try {
      expect((await call('GET', '/api/settings/attendance', boss)).json()).toEqual(defaults);
      expect((await call('GET', '/api/settings/attendance', teacher)).statusCode).toBe(403);
      expect((await call('PUT', '/api/settings/attendance', teacher, defaults)).statusCode).toBe(
        403,
      );

      // The location check without a place, or with one that is nowhere, is refused.
      const nowhere = await call('PUT', '/api/settings/attendance', boss, {
        ...defaults,
        location: true,
      });
      expect(nowhere.statusCode).toBe(400);
      const offMap = await call('PUT', '/api/settings/attendance', boss, {
        ...defaults,
        location: true,
        latitude: 95,
        longitude: 74.5,
        radiusM: 200,
      });
      expect(offMap.statusCode).toBe(400);

      const chosen = {
        windowMinutes: 15,
        autoMinutes: 0,
        userVerification: false,
        location: true,
        latitude: 15.8497,
        longitude: 74.4977,
        radiusM: 250,
        selfie: true,
      };
      const saved = await call('PUT', '/api/settings/attendance', boss, chosen);
      expect(saved.json()).toEqual(chosen);
      expect((await call('GET', '/api/settings/attendance', boss)).json()).toEqual(chosen);
      const audited = await runWithTenant(a.id, () =>
        db
          .selectFrom('audit_log')
          .select(['before', 'after'])
          .where('action', '=', 'settings.attendance_changed')
          .orderBy('seq', 'desc')
          .limit(1)
          .executeTakeFirstOrThrow(),
      );
      expect(audited.after).toMatchObject({ windowMinutes: 15, selfie: true });
      expect(audited.before).toMatchObject({ windowMinutes: 10, selfie: false });

      // A stored value outside the rules (from before this screen) still opens the screen, and
      // the principal can put it right (review, 6 Dec 2026).
      await setting('attendance.radius_m', 30);
      const odd = await call('GET', '/api/settings/attendance', boss);
      expect(odd.statusCode).toBe(200);
      expect(odd.json<{ radiusM: number }>().radiusM).toBe(30);
      expect(
        (await call('PUT', '/api/settings/attendance', boss, chosen)).json<{ radiusM: number }>()
          .radiusM,
      ).toBe(250);

      // A place sent to six decimals is kept, and audited, to four (review, 6 Dec 2026).
      await call('PUT', '/api/settings/attendance', boss, {
        ...chosen,
        latitude: 15.849712,
        longitude: 74.497734,
      });
      expect(
        (await call('GET', '/api/settings/attendance', boss)).json<{
          latitude: number;
          longitude: number;
        }>(),
      ).toMatchObject({ latitude: 15.8497, longitude: 74.4977 });
      const precise = await runWithTenant(a.id, () =>
        db
          .selectFrom('audit_log')
          .select('after')
          .where('action', '=', 'settings.attendance_changed')
          .orderBy('seq', 'desc')
          .limit(1)
          .executeTakeFirstOrThrow(),
      );
      expect(precise.after).toMatchObject({ latitude: 15.8497, longitude: 74.4977 });

      // The next window takes them: 15 minutes, and its options.
      const { response } = await open(await session());
      const window = response.json<{
        serverTime: number;
        closesAt: string;
        options: { userVerification: boolean; location: boolean; selfie: boolean };
      }>();
      const minutes = (Date.parse(window.closesAt) - window.serverTime) / 60_000;
      expect(minutes).toBeGreaterThan(14.9);
      expect(minutes).toBeLessThanOrEqual(15);
      expect(window.options).toEqual({ userVerification: false, location: true, selfie: true });
    } finally {
      await clear(
        'attendance.window_minutes',
        'attendance.user_verification',
        'attendance.location',
        'attendance.latitude',
        'attendance.longitude',
        'attendance.radius_m',
        'attendance.selfie',
      );
    }
  });
});

const nowIst = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date());
const planAt = async (scheduledOn: string, startTime: string) =>
  (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn,
      startTime,
      dishIds: [dish],
    })
  ).json<{ id: string }>().id;

describe('Phase 15g: attendance opening and closing by itself', () => {
  it('keeps a window opened around the start until 15 minutes after it, and says when', async () => {
    await setting('attendance.auto_minutes', 15);
    try {
      const id = await planAt(todayIn(ZONE), nowIst());
      const roster = (await call('GET', `/api/sessions/${id}/attendance`, teacher)).json<{
        session: { startsAt: string; autoOpensAt: string; autoClosesAt: string };
      }>();
      const start = Date.parse(roster.session.startsAt);
      expect(Date.parse(roster.session.autoOpensAt)).toBe(start - 15 * 60_000);
      expect(Date.parse(roster.session.autoClosesAt)).toBe(start + 15 * 60_000);
      const { response } = await open(id);
      const window = response.json<{ closesAt: string }>();
      expect(Date.parse(window.closesAt)).toBe(start + 15 * 60_000);
      // Away from its start (yesterday's), a window is open for its usual minutes.
      const other = await planAt(todayIn(ZONE, new Date(Date.now() - 86_400_000)), '08:00');
      const late = (await open(other)).response.json<{ closesAt: string; serverTime: number }>();
      const minutes = (Date.parse(late.closesAt) - late.serverTime) / 60_000;
      expect(minutes).toBeGreaterThan(9.9);
      expect(minutes).toBeLessThanOrEqual(10);
    } finally {
      await setting('attendance.auto_minutes', 0);
    }
    // Off (0): no times to open by itself.
    const id = await planAt(todayIn(ZONE), nowIst());
    const roster = (await call('GET', `/api/sessions/${id}/attendance`, teacher)).json<{
      session: { autoOpensAt: string | null };
    }>();
    expect(roster.session.autoOpensAt).toBeNull();
  });

  it('keeps the setting when a screen from before leaves it out; 15 by default', async () => {
    await setting('attendance.auto_minutes', 20);
    try {
      const before = (await call('GET', '/api/settings/attendance', boss)).json<{
        autoMinutes: number;
      }>();
      expect(before.autoMinutes).toBe(20);
      const older = Object.fromEntries(
        Object.entries(before).filter(([key]) => key !== 'autoMinutes'),
      );
      expect((await call('PUT', '/api/settings/attendance', boss, older)).statusCode).toBe(200);
      expect(
        (await call('GET', '/api/settings/attendance', boss)).json<{ autoMinutes: number }>()
          .autoMinutes,
      ).toBe(20);
      expect(
        (await call('PUT', '/api/settings/attendance', boss, { ...before, autoMinutes: 61 }))
          .statusCode,
      ).toBe(400);
      // A college that never chose has the default (Kishan, 14 Dec 2026).
      await clear('attendance.auto_minutes');
      expect(
        (await call('GET', '/api/settings/attendance', boss)).json<{ autoMinutes: number }>()
          .autoMinutes,
      ).toBe(15);
    } finally {
      await setting('attendance.auto_minutes', 0);
    }
  });

  it('keeps closed a window opened by hand before the start time and closed early in it; one that ran out does not count (review, 14 Dec 2026)', async () => {
    await setting('attendance.auto_minutes', 15);
    try {
      const id = await planAt(todayIn(ZONE), nowIst());
      const backdate = (windowId: string, patch: { opened_at?: Date; closes_at?: Date }) =>
        runWithTenant(a.id, () =>
          db.updateTable('attendance_windows').set(patch).where('id', '=', windowId).execute(),
        );
      // Opened by hand 25 minutes ago (before the time around the start), closed early now.
      const early = (await open(id)).window.id;
      await backdate(early, { opened_at: new Date(Date.now() - 25 * 60_000) });
      await call('POST', `/api/attendance/windows/${early}/close`, teacher);
      const refused = await call('POST', `/api/sessions/${id}/attendance/window?auto=1`, teacher);
      expect(refused.json<{ error: string }>().error).toBe('already_opened');

      // Another practical: its earlier window ran out at its time, inside the time around the start.
      const other = await planAt(todayIn(ZONE), nowIst());
      const ran = (await open(other)).window.id;
      await backdate(ran, {
        opened_at: new Date(Date.now() - 25 * 60_000),
        closes_at: new Date(Date.now() - 1_000),
      });
      const opened = await call('POST', `/api/sessions/${other}/attendance/window?auto=1`, teacher);
      expect(opened.statusCode).toBe(200);
      expect(opened.json<{ id: string }>().id).not.toBe(ran);
    } finally {
      await setting('attendance.auto_minutes', 0);
    }
  });

  it('opened by hand around the start, lasts its own minutes when they run later', async () => {
    await setting('attendance.auto_minutes', 15);
    await setting('attendance.window_minutes', 40);
    try {
      const id = await planAt(todayIn(ZONE), nowIst());
      const w = (await open(id)).response.json<{ closesAt: string; serverTime: number }>();
      const minutes = (Date.parse(w.closesAt) - w.serverTime) / 60_000;
      expect(minutes).toBeGreaterThan(39.9);
      expect(minutes).toBeLessThanOrEqual(40);
    } finally {
      await setting('attendance.auto_minutes', 0);
      await clear('attendance.window_minutes');
    }
  });

  it('opens by itself only around the start and only once, so closing early holds (review, 14 Dec 2026)', async () => {
    await setting('attendance.auto_minutes', 15);
    try {
      const id = await planAt(todayIn(ZONE), nowIst());
      const auto = () => call('POST', `/api/sessions/${id}/attendance/window?auto=1`, teacher);
      const first = await auto();
      expect(first.statusCode).toBe(200);
      const { id: windowId } = first.json<{ id: string }>();
      // The same window while it is open.
      expect((await auto()).json<{ id: string }>().id).toBe(windowId);
      expect(
        (await call('POST', `/api/attendance/windows/${windowId}/close`, teacher)).statusCode,
      ).toBe(200);
      // Closed early, it is not opened again by a screen...
      const again = await auto();
      expect(again.statusCode).toBe(409);
      expect(again.json<{ error: string }>().error).toBe('already_opened');
      // ...nor by the lab screen, which also gets no secret and no names.
      const screen = await call('POST', `/api/sessions/${id}/attendance/screen`, teacher);
      expect(screen.statusCode).toBe(200);
      expect(screen.json()).toMatchObject({ window: null, present: 0 });
      // By hand it opens, for at least its own minutes.
      const byHand = await open(id);
      expect(byHand.response.statusCode).toBe(200);
      const shown = (await call('POST', `/api/sessions/${id}/attendance/screen`, teacher)).json<{
        window: { qr: string; typed: string } | null;
      }>();
      expect(shown.window?.typed).toMatch(/^\d{6}$/);
      const text = JSON.stringify(shown);
      expect(text).not.toContain('secret');
      expect(text).not.toContain('"name"');
      expect(text).not.toContain('"urn"');
      // Away from its start, a screen cannot open it by itself.
      const other = await planAt(todayIn(ZONE, new Date(Date.now() - 86_400_000)), '08:00');
      const off = await call('POST', `/api/sessions/${other}/attendance/window?auto=1`, teacher);
      expect(off.statusCode).toBe(409);
      expect(off.json<{ error: string }>().error).toBe('not_now');
      // Only the class's staff.
      expect((await call('POST', `/api/sessions/${id}/attendance/screen`, pupil)).statusCode).toBe(
        403,
      );
    } finally {
      await setting('attendance.auto_minutes', 0);
    }
  });
});

const newLab = async () =>
  (await call('POST', '/api/labs', boss, { name: `Kitchen ${tag()}` })).json<{ id: string }>().id;
/** The device's cookie from the pairing answer. */
const deviceCookie = (setCookie: string | string[] | undefined) =>
  String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(';')[0] ?? '';

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
/**
 * A practical in a lab today, from `from` to `to` minutes around now. Booked as clock times
 * around now, a practical near midnight ran into the wrong day, and these tests failed every night
 * (16 Dec 2026, docs/qa/phase-20.md). So it is booked through the API on yesterday's date, at
 * 12:00 plus the minutes: two keep their order and gaps, and a booking can never meet a practical
 * already placed around now, whatever the hour. Then it is moved to today and the exact moments.
 */
const practical = async (labId: string, from: number, to: number, more: object = {}) => {
  const { id } = (
    await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      labId,
      scheduledOn: todayIn(ZONE, new Date(Date.now() - 86_400_000)),
      startTime: clock(720 + from),
      endTime: clock(720 + to),
      dishIds: [dish],
      ...more,
    })
  ).json<{ id?: string }>();
  // A refused booking must fail here, not pass later as "no practical".
  if (!id) throw new Error('The practical was not booked.');
  const now = Date.now();
  await runWithTenant(a.id, () =>
    db
      .updateTable('activity_sessions')
      .set({
        scheduled_on: todayIn(ZONE),
        starts_at: new Date(now + from * 60_000),
        ends_at: new Date(now + to * 60_000),
      })
      .where('id', '=', id)
      .execute(),
  );
  return id;
};

const ageScreen = (
  labId: string,
  times: { rotated_at?: Date; next_offered_at?: Date; token_used_at?: Date },
) =>
  runWithTenant(a.id, () =>
    db.updateTable('lab_screens').set(times).where('lab_id', '=', labId).execute(),
  );
const screenActions = async (labId: string) =>
  (
    await runWithTenant(a.id, () =>
      db
        .selectFrom('lab_screens as d')
        .innerJoin('audit_log as l', 'l.entity_id', 'd.id')
        .select('l.action')
        .where('d.lab_id', '=', labId)
        .execute(),
    )
  ).map((x) => x.action);
const pairedTo = async (labId: string) => {
  const { pairCode } = (
    await call('POST', `/api/labs/${labId}/screens`, boss, { name: `Screen ${tag()}` })
  ).json<{ pairCode: string }>();
  return deviceCookie(
    (await call('POST', '/api/lab-screen/pair', '', { code: pairCode })).headers['set-cookie'],
  );
};

describe('Phase 15g: a lab’s own screen, paired once, with no staff account (Kishan, 14 Dec 2026)', () => {
  type Now = {
    labName: string;
    nextStartsAt: string | null;
    screen: { window: { qr: string; typed: string } | null; present: number; total: number } | null;
  };

  it('pairs once with the principal’s code, shows only that lab’s code and counts, and can be switched off', async () => {
    const kitchen = await newLab();
    // Only the principal registers screens.
    expect(
      (await call('POST', `/api/labs/${kitchen}/screens`, teacher, { name: 'Wall tablet' }))
        .statusCode,
    ).toBe(403);
    const made = await call('POST', `/api/labs/${kitchen}/screens`, boss, { name: 'Wall tablet' });
    expect(made.statusCode).toBe(200);
    const { id: screenId, pairCode } = made.json<{ id: string; pairCode: string }>();
    expect(pairCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    // A wrong code pairs nothing; a device that is not paired sees nothing.
    expect((await call('POST', '/api/lab-screen/pair', '', { code: 'AAAA-AAAA' })).statusCode).toBe(
      400,
    );
    expect((await call('POST', '/api/lab-screen/now', '')).statusCode).toBe(401);
    // The device pairs (typed in any case, with or without the dash), once.
    const paired = await call('POST', '/api/lab-screen/pair', '', {
      code: pairCode.toLowerCase().replace('-', ''),
    });
    expect(paired.statusCode).toBe(200);
    const cookie = deviceCookie(paired.headers['set-cookie']);
    expect(String(paired.headers['set-cookie'])).toContain('HttpOnly');
    expect(String(paired.headers['set-cookie'])).toContain('SameSite=Strict');
    expect((await call('POST', '/api/lab-screen/pair', '', { code: pairCode })).statusCode).toBe(
      400,
    );
    // Nothing on in the lab yet.
    const idle = (await call('POST', '/api/lab-screen/now', cookie)).json<Now>();
    expect(idle.screen).toBeNull();
    // A practical in the lab now: the screen opens attendance by itself and shows the code.
    await setting('attendance.auto_minutes', 15);
    try {
      await call('POST', '/api/sessions', boss, {
        kind: 'kitchen_lab',
        batchId,
        labId: kitchen,
        scheduledOn: todayIn(ZONE),
        startTime: nowIst(),
        dishIds: [dish],
      });
      const on = await call('POST', '/api/lab-screen/now', cookie);
      expect(on.statusCode).toBe(200);
      const body = on.json<Now>();
      expect(body.screen?.window?.typed).toMatch(/^\d{6}$/);
      expect(body.screen?.present).toBe(0);
      const text = on.body;
      expect(text).not.toContain('secret');
      expect(text).not.toContain('"name":"Synthetic');
      // The device's cookie opens nothing of the staff app.
      expect((await call('GET', '/api/sessions?range=today', cookie)).statusCode).toBe(401);
      // Switched off by the principal, it shows nothing any more.
      expect((await call('POST', `/api/lab-screens/${screenId}/revoke`, boss)).statusCode).toBe(
        200,
      );
      expect((await call('POST', '/api/lab-screen/now', cookie)).statusCode).toBe(401);
      const listed = (await call('GET', `/api/labs/${kitchen}/screens`, boss)).json<
        { id: string; revoked: boolean; paired: boolean }[]
      >();
      expect(listed).toEqual([
        expect.objectContaining({ id: screenId, revoked: true, paired: true }),
      ]);
    } finally {
      await setting('attendance.auto_minutes', 0);
    }
  });

  it('opens the next of two practicals back to back on time, and says when the next starts between them (review, 14 Dec 2026)', async () => {
    await setting('attendance.auto_minutes', 15);
    try {
      const kitchen = await newLab();
      const cookie = await pairedTo(kitchen);
      await practical(kitchen, -60, 10);
      await practical(kitchen, 10, 70);
      // The first is still under way, but the second's attendance time has begun: its code shows.
      const shown = (await call('POST', '/api/lab-screen/now', cookie)).json<Now>();
      expect(shown.screen?.window).not.toBeNull();
      const windows = await runWithTenant(a.id, () =>
        db
          .selectFrom('attendance_windows as w')
          .innerJoin('activity_sessions as s', 's.id', 'w.session_id')
          .select('s.starts_at')
          .where('s.lab_id', '=', kitchen)
          .execute(),
      );
      // The window opened is the second practical's.
      expect(windows).toHaveLength(1);
      expect(windows[0]?.starts_at.getTime()).toBeGreaterThan(Date.now());
      // Between practicals: nothing now, and when the next starts.
      const quiet = await newLab();
      const quietCookie = await pairedTo(quiet);
      await practical(quiet, 180, 240);
      const between = (await call('POST', '/api/lab-screen/now', quietCookie)).json<Now>();
      expect(between.screen).toBeNull();
      expect(between.nextStartsAt).not.toBeNull();
    } finally {
      await setting('attendance.auto_minutes', 0);
    }
  });

  it('names the screen, not a person, on the windows it opens; an archived lab’s screen shows nothing (review, 14 Dec 2026)', async () => {
    const kitchen = await newLab();
    const cookie = await pairedTo(kitchen);
    await setting('attendance.auto_minutes', 15);
    try {
      await practical(kitchen, 0, 60);
      expect(
        (await call('POST', '/api/lab-screen/now', cookie)).json<Now>().screen?.window,
      ).not.toBeNull();
      const opened = await runWithTenant(a.id, () =>
        db
          .selectFrom('attendance_windows as w')
          .innerJoin('activity_sessions as s', 's.id', 'w.session_id')
          .select(['w.id', 'w.opened_by', 'w.lab_screen_id'])
          .where('s.lab_id', '=', kitchen)
          .executeTakeFirstOrThrow(),
      );
      expect(opened.opened_by).toBeNull();
      expect(opened.lab_screen_id).not.toBeNull();
      const audit = await runWithTenant(a.id, () =>
        db
          .selectFrom('audit_log')
          .select(['actor_kind', 'actor_id', 'after'])
          .where('action', '=', 'attendance.window_opened')
          .where('after', '@>', JSON.stringify({ windowId: opened.id }))
          .executeTakeFirstOrThrow(),
      );
      expect(audit).toMatchObject({ actor_kind: 'system', actor_id: null });
      expect(audit.after).toMatchObject({ labScreenId: opened.lab_screen_id });
    } finally {
      await setting('attendance.auto_minutes', 0);
    }
    // Archived, the lab's screen shows nothing.
    await call('PATCH', `/api/labs/${kitchen}`, boss, { status: 'archived' });
    expect((await call('POST', '/api/lab-screen/now', cookie)).statusCode).toBe(401);
  });

  it('keeps a screen whose answer with a new token was lost (review round 2, 14 Dec 2026)', async () => {
    const kitchen = await newLab();
    const first = await pairedTo(kitchen);
    await ageScreen(kitchen, { rotated_at: msAgo(2 * 60_000) });
    // The answer offering a new token never reaches the device (Wi-Fi drops, the screen sleeps).
    const lost = await call('POST', '/api/lab-screen/now', first);
    expect(lost.statusCode).toBe(200);
    expect(deviceCookie(lost.headers['set-cookie'])).not.toBe(first);
    // It keeps asking with the token it has: at once, and minutes later.
    const again = await call('POST', '/api/lab-screen/now', first);
    expect(again.statusCode).toBe(200);
    expect(again.headers['set-cookie']).toBeUndefined();
    await ageScreen(kitchen, { rotated_at: msAgo(5 * 60_000), next_offered_at: msAgo(3 * 60_000) });
    const later = await call('POST', '/api/lab-screen/now', first);
    expect(later.statusCode).toBe(200);
    // A fresh offer, which this time arrives and takes over.
    const second = deviceCookie(later.headers['set-cookie']);
    expect(second).not.toBe(first);
    expect((await call('POST', '/api/lab-screen/now', second)).statusCode).toBe(200);
    expect(await screenActions(kitchen)).not.toContain('lab_screen.cloned');
  });

  it('refuses a copy of the token before while the screen uses its new one (review, 14 Dec 2026)', async () => {
    const kitchen = await newLab();
    const first = await pairedTo(kitchen);
    await ageScreen(kitchen, { rotated_at: msAgo(2 * 60_000) });
    const offered = await call('POST', '/api/lab-screen/now', first);
    const second = deviceCookie(offered.headers['set-cookie']);
    // The device sends the new token back: it takes over.
    expect((await call('POST', '/api/lab-screen/now', second)).statusCode).toBe(200);
    // The old one still works for a moment (a request on its way)...
    expect((await call('POST', '/api/lab-screen/now', first)).statusCode).toBe(200);
    // ...but not later, while the screen uses the new one: a copy gets nothing.
    await ageScreen(kitchen, { rotated_at: msAgo(5 * 60_000) });
    expect((await call('POST', '/api/lab-screen/now', first)).statusCode).toBe(409);
    expect((await call('POST', '/api/lab-screen/now', second)).statusCode).toBe(200);
    // If the screen goes quiet and the copy takes it over, the screen's own token is spent: when
    // it comes back, the screen is switched off (the restart test below).
  });

  it('takes back a device that fell back to its previous token after a restart (review round 3, 14 Dec 2026)', async () => {
    const kitchen = await newLab();
    const first = await pairedTo(kitchen);
    await ageScreen(kitchen, { rotated_at: msAgo(2 * 60_000) });
    const second = deviceCookie(
      (await call('POST', '/api/lab-screen/now', first)).headers['set-cookie'],
    );
    expect((await call('POST', '/api/lab-screen/now', second)).statusCode).toBe(200);
    // While the new token is in use, the old one is refused but nothing is switched off.
    await ageScreen(kitchen, { rotated_at: msAgo(60_000) });
    const busy = await call('POST', '/api/lab-screen/now', first);
    expect(busy.statusCode).toBe(409);
    expect((await call('POST', '/api/lab-screen/now', second)).statusCode).toBe(200);
    // The power fails; the browser restarts from its cookie file, which still had the old token.
    // Minutes on, the new one has gone quiet: the old one is this screen again.
    await ageScreen(kitchen, { rotated_at: msAgo(3 * 60_000), token_used_at: msAgo(3 * 60_000) });
    expect((await call('POST', '/api/lab-screen/now', first)).statusCode).toBe(200);
    expect((await call('POST', '/api/lab-screen/now', first)).statusCode).toBe(200);
    expect(await screenActions(kitchen)).not.toContain('lab_screen.cloned');
    // The token it dropped is spent: if it comes back, two devices held the screen.
    expect((await call('POST', '/api/lab-screen/now', second)).statusCode).toBe(401);
    expect(await screenActions(kitchen)).toContain('lab_screen.cloned');
  });

  it('switches a screen off when a copy took over its offer (review round 2, 14 Dec 2026)', async () => {
    const kitchen = await newLab();
    const first = await pairedTo(kitchen);
    await ageScreen(kitchen, { rotated_at: msAgo(2 * 60_000) });
    // The real screen is offered a new token and keeps it...
    const real = deviceCookie(
      (await call('POST', '/api/lab-screen/now', first)).headers['set-cookie'],
    );
    // ...while a copy of the old cookie asks after the offer has gone stale, and gets its own.
    await ageScreen(kitchen, { next_offered_at: msAgo(2 * 60_000) });
    const copy = deviceCookie(
      (await call('POST', '/api/lab-screen/now', first)).headers['set-cookie'],
    );
    expect(copy).not.toBe(real);
    // The replaced offer comes back: two devices hold this screen.
    expect((await call('POST', '/api/lab-screen/now', real)).statusCode).toBe(401);
    expect((await call('POST', '/api/lab-screen/now', copy)).statusCode).toBe(401);
    expect(await screenActions(kitchen)).toContain('lab_screen.cloned');
  });

  it('works on its own college’s host only', async () => {
    const kitchen = await newLab();
    const { pairCode } = (
      await call('POST', `/api/labs/${kitchen}/screens`, boss, { name: 'Wall tablet' })
    ).json<{ pairCode: string }>();
    const other = await newCollege();
    const elsewhere = (url: string, cookie: string, payload?: object) =>
      app.inject(other.host, { method: 'POST', url, cookie, ...(payload ? { payload } : {}) });
    expect((await elsewhere('/api/lab-screen/pair', '', { code: pairCode })).statusCode).toBe(400);
    const cookie = deviceCookie(
      (await call('POST', '/api/lab-screen/pair', '', { code: pairCode })).headers['set-cookie'],
    );
    expect((await elsewhere('/api/lab-screen/now', cookie)).statusCode).toBe(401);
    expect((await call('POST', '/api/lab-screen/now', cookie)).statusCode).toBe(200);
  });

  it('refuses a code once it has expired', async () => {
    const kitchen = await newLab();
    const made = (
      await call('POST', `/api/labs/${kitchen}/screens`, boss, { name: 'Old phone' })
    ).json<{
      id: string;
      pairCode: string;
    }>();
    await runWithTenant(a.id, () =>
      db
        .updateTable('lab_screens')
        .set({ pair_expires_at: new Date(Date.now() - 1000) })
        .where('id', '=', made.id)
        .execute(),
    );
    expect(
      (await call('POST', '/api/lab-screen/pair', '', { code: made.pairCode })).statusCode,
    ).toBe(400);
  });
});

const codeOf = async (labId: string) =>
  (
    await runWithTenant(a.id, () =>
      db.selectFrom('labs').select('poster_code').where('id', '=', labId).executeTakeFirstOrThrow(),
    )
  ).poster_code ?? '';
const entryOf = async (studentId: string, sessionId: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('attendance_entries')
      .select(['status', 'method', 'window_id'])
      .where('student_id', '=', studentId)
      .where('session_id', '=', sessionId)
      .executeTakeFirst(),
  );

/** The lab's poster, printed: what its QR code holds. */
const printed = async (labId: string) => {
  expect((await call('GET', `/api/labs/${labId}/poster`, boss)).statusCode).toBe(200);
  return `http://${a.host}/scan/${await codeOf(labId)}`;
};
it('is printed by the principal as a PDF, with the same code every time', async () => {
  const lab = await newLab();
  const first = await call('GET', `/api/labs/${lab}/poster`, boss);
  expect(first.statusCode).toBe(200);
  expect(first.headers['content-type']).toBe('application/pdf');
  expect(first.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  const code = await codeOf(lab);
  expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect((await call('GET', `/api/labs/${lab}/poster`, boss)).statusCode).toBe(200);
  expect(await codeOf(lab)).toBe(code);
  expect((await call('GET', `/api/labs/${lab}/poster`, teacher)).statusCode).toBe(403);
  expect((await call('GET', `/api/labs/${lab}/poster`, pupil)).statusCode).toBe(403);
});

describe('Phase 16a: a lab’s printed attendance poster (Kishan, 14 Dec 2026; ADR-0027)', () => {
  it('marks a student of the class present for the practical in that lab now, once', async () => {
    const lab = await newLab();
    const sessionId = await practical(lab, -5, 60);
    const poster = await printed(lab);
    const s = await freshStudent();
    const marked = await scanPoster(s.cookie, s.device, poster);
    expect(marked.statusCode).toBe(200);
    expect(marked.json()).toMatchObject({ status: 'present', already: false });
    // Read from the poster, not typed: no "typed" note for the professor.
    expect(marked.json<{ flags: string[] }>().flags).not.toContain('typed_code');
    // Again: nothing more.
    expect((await scanPoster(s.cookie, s.device, poster)).json()).toMatchObject({ already: true });
    expect(await entryOf(s.person.id, sessionId)).toEqual({
      status: 'present',
      method: 'poster',
      window_id: null,
    });
    // The professor's roster counts them.
    const roster = await call('GET', `/api/sessions/${sessionId}/attendance`, teacher);
    expect(JSON.stringify(roster.json())).toContain(s.person.id);
  });

  it('marks late after the first 15 minutes, and opens 15 minutes before the start', async () => {
    const late = await newLab();
    await practical(late, -30, 60);
    const s = await freshStudent();
    expect((await scanPoster(s.cookie, s.device, await printed(late))).json()).toMatchObject({
      status: 'late',
    });
    const early = await newLab();
    await practical(early, 40, 100);
    const t = await freshStudent();
    const refused = await scanPoster(t.cookie, t.device, await printed(early));
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ error: string; message: string }>()).toMatchObject({
      error: 'too_early',
      message: expect.stringMatching(/opens at/),
    });
  });

  it('refuses another class, a lab with nothing now, a cancelled practical and one closed by hand', async () => {
    const lab = await newLab();
    const sessionId = await practical(lab, -5, 60);
    const poster = await printed(lab);
    // A student of another class.
    const stranger = await newPerson(a, 'student');
    const cookie = (await signIn(app, a, stranger)).cookie;
    const device = await phone();
    await call('POST', '/api/attendance/device', cookie, { publicKey: device.publicKey });
    expect((await scanPoster(cookie, device, poster)).json<{ error: string }>().error).toBe(
      'not_in_class',
    );
    // A lab with no practical now.
    const s = await freshStudent();
    expect(
      (await scanPoster(s.cookie, s.device, await printed(await newLab()))).json<{
        error: string;
      }>().error,
    ).toBe('no_practical');
    // Closed by the professor's hand: no more scans, even from the poster.
    const { window } = await open(sessionId);
    await call('POST', `/api/attendance/windows/${window.id}/close`, teacher);
    expect((await scanPoster(s.cookie, s.device, poster)).json<{ error: string }>().error).toBe(
      'closed',
    );
    // Cancelled.
    const other = await newLab();
    const cancelled = await practical(other, -5, 60);
    await call('POST', `/api/sessions/${cancelled}/cancel`, boss);
    expect(
      (await scanPoster(s.cookie, s.device, await printed(other))).json<{ error: string }>().error,
    ).toBe('no_practical');
  });

  it('takes the practical around its start when two follow each other', async () => {
    const lab = await newLab();
    await practical(lab, -60, 5);
    const next = await practical(lab, 5, 65);
    const s = await freshStudent();
    expect((await scanPoster(s.cookie, s.device, await printed(lab))).statusCode).toBe(200);
    expect((await entryOf(s.person.id, next))?.status).toBe('present');
  });

  it('stops working once replaced, and an archived lab’s poster is refused', async () => {
    const lab = await newLab();
    await practical(lab, -5, 60);
    const old = await printed(lab);
    expect((await call('POST', `/api/labs/${lab}/poster/replace`, boss)).statusCode).toBe(200);
    const s = await freshStudent();
    expect((await scanPoster(s.cookie, s.device, old)).json<{ error: string }>().error).toBe(
      'unknown_poster',
    );
    const now = await printed(lab);
    expect(now).not.toBe(old);
    expect((await scanPoster(s.cookie, s.device, now)).statusCode).toBe(200);
    await call('PATCH', `/api/labs/${lab}`, boss, { status: 'archived' });
    expect((await call('GET', `/api/labs/${lab}/poster`, boss)).statusCode).toBe(409);
  });

  it('needs a fresh moment from the server: an old or another student’s signature is refused (review)', async () => {
    const lab = await newLab();
    await practical(lab, -5, 60);
    const poster = await printed(lab);
    const s = await freshStudent();
    const other = await freshStudent();
    // Another student's moment.
    const otherMoment = (await call('GET', '/api/attendance/challenge', other.cookie)).json<{
      at: number;
      proof: string;
    }>();
    const borrowed = await call('POST', '/api/attendance/scan', s.cookie, {
      code: poster,
      thumbprint: s.device.thumbprint,
      signature: await s.device.sign(`${poster}|${otherMoment.at}`),
      signedAt: otherMoment.at,
      challenge: otherMoment.proof,
    });
    expect(borrowed.json<{ error: string }>().error).toBe('stale_scan');
    // None at all, signed by the phone's own clock.
    expect((await scan(s.cookie, s.device, poster)).json<{ error: string }>().error).toBe(
      'stale_scan',
    );
    // Kept and sent three minutes later.
    const myMoment = (await call('GET', '/api/attendance/challenge', s.cookie)).json<{
      at: number;
      proof: string;
    }>();
    const signature = await s.device.sign(`${poster}|${myMoment.at}`);
    const later = vi.spyOn(Date, 'now').mockReturnValue(myMoment.at + 3 * 60_000);
    try {
      const replayed = await call('POST', '/api/attendance/scan', s.cookie, {
        code: poster,
        thumbprint: s.device.thumbprint,
        signature,
        signedAt: myMoment.at,
        challenge: myMoment.proof,
      });
      expect(replayed.json<{ error: string }>().error).toBe('stale_scan');
    } finally {
      later.mockRestore();
    }
  });

  it('works again once the professor reopens attendance they closed (review)', async () => {
    const lab = await newLab();
    const sessionId = await practical(lab, -5, 60);
    const poster = await printed(lab);
    const first = await open(sessionId);
    await call('POST', `/api/attendance/windows/${first.window.id}/close`, teacher);
    const s = await freshStudent();
    expect((await scanPoster(s.cookie, s.device, poster)).json<{ error: string }>().error).toBe(
      'closed',
    );
    await open(sessionId);
    expect((await scanPoster(s.cookie, s.device, poster)).statusCode).toBe(200);
  });

  it('refuses a draft practical and another college’s student, and records a late scan’s status (review)', async () => {
    const lab = await newLab();
    await practical(lab, -5, 60, { publish: 'draft' });
    const poster = await printed(lab);
    const s = await freshStudent();
    expect((await scanPoster(s.cookie, s.device, poster)).json<{ error: string }>().error).toBe(
      'no_practical',
    );
    // A student of another college: the code means nothing there.
    const elsewhere = await newCollege();
    const outsiderPerson = await newPerson(elsewhere, 'student');
    const cookie = (await signIn(app, elsewhere, outsiderPerson)).cookie;
    const device = await phone();
    const set = (url: string, payload?: object) =>
      app.inject(elsewhere.host, { method: 'POST', url, cookie, ...(payload ? { payload } : {}) });
    await set('/api/attendance/device', { publicKey: device.publicKey });
    const { at, proof } = (
      await app.inject(elsewhere.host, { method: 'GET', url: '/api/attendance/challenge', cookie })
    ).json<{ at: number; proof: string }>();
    const foreign = await set('/api/attendance/scan', {
      code: poster,
      thumbprint: device.thumbprint,
      signature: await device.sign(`${poster}|${at}`),
      signedAt: at,
      challenge: proof,
    });
    expect(foreign.json<{ error: string }>().error).toBe('unknown_poster');
    // Late: its history says so.
    const lateLab = await newLab();
    const lateSession = await practical(lateLab, -30, 60);
    const t = await freshStudent();
    expect((await scanPoster(t.cookie, t.device, await printed(lateLab))).json()).toMatchObject({
      status: 'late',
    });
    const history = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events as e')
        .innerJoin('attendance_entries as x', 'x.id', 'e.entity_id')
        .select('e.to_status')
        .where('x.session_id', '=', lateSession)
        .where('x.student_id', '=', t.person.id)
        .execute(),
    );
    expect(history.map((h) => h.to_status)).toEqual(['late']);
  });
});

// One fixed address, as a whole campus behind one IP: the helper otherwise gives every request a new one.
const pairFromOneAddress = (code: string) =>
  app.inject(a.host, {
    method: 'POST',
    url: '/api/lab-screen/pair',
    remoteAddress: '203.0.113.77',
    payload: { code },
  });
describe('pairing tries count against the code, not the address (audit A57)', () => {
  it('pairs with the right code whatever wrong tries came from the same address', async () => {
    const kitchen = await newLab();
    const { pairCode } = (
      await call('POST', `/api/labs/${kitchen}/screens`, boss, { name: 'Wall tablet' })
    ).json<{ pairCode: string }>();
    for (let n = 0; n < 25; n += 1)
      expect((await pairFromOneAddress('ZZZZ-ZZZZ')).statusCode).toBe(400);
    expect((await pairFromOneAddress(pairCode)).statusCode).toBe(200);
  });

  it('lets one address count at most 50 wrong codes in 15 minutes, so it alone cannot lock a code; the right code still pairs from it (review)', async () => {
    const kitchen = await newLab();
    const { id, pairCode } = (
      await call('POST', `/api/labs/${kitchen}/screens`, boss, { name: 'Wall tablet' })
    ).json<{ id: string; pairCode: string }>();
    const fromOff = (code: string) =>
      app.inject(a.host, {
        method: 'POST',
        url: '/api/lab-screen/pair',
        remoteAddress: '198.51.100.9',
        payload: { code },
      });
    const answers: number[] = [];
    for (let n = 0; n < 60; n += 1) answers.push((await fromOff('ZZZZ-ZZZZ')).statusCode);
    expect(answers.filter((s) => s === 400)).toHaveLength(50);
    expect(answers.filter((s) => s === 429)).toHaveLength(10);
    const counted = await runWithTenant(a.id, () =>
      db
        .selectFrom('lab_screens')
        .select('pair_failures')
        .where('id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(counted.pair_failures).toBe(50);
    expect((await fromOff(pairCode)).statusCode).toBe(200);
  });

  it('locks a code once 1,000 wrong codes were tried in its college while it waited', async () => {
    const kitchen = await newLab();
    const { id, pairCode } = (
      await call('POST', `/api/labs/${kitchen}/screens`, boss, { name: 'Wall tablet' })
    ).json<{ id: string; pairCode: string }>();
    await runWithTenant(a.id, () =>
      db.updateTable('lab_screens').set({ pair_failures: 999 }).where('id', '=', id).execute(),
    );
    expect((await call('POST', '/api/lab-screen/pair', '', { code: 'ZZZZ-ZZZZ' })).statusCode).toBe(
      400,
    );
    const locked = await call('POST', '/api/lab-screen/pair', '', { code: pairCode });
    expect(locked.statusCode).toBe(409);
    expect(locked.json<{ error: string }>().error).toBe('code_locked');
  });
});

describe('a selfie whose save was applied though its answer was lost (review of A92, A93)', () => {
  it('keeps the file and the selfie', async () => {
    await setting('attendance.selfie', true);
    const put = app.storage.put.bind(app.storage);
    const transaction = db.transaction.bind(db);
    let stored = '';
    let lost = false;
    const putSpy = vi.spyOn(app.storage, 'put').mockImplementation(async (key, bytes) => {
      await put(key, bytes);
      if (key.includes('/selfies/')) stored = key;
    });
    // The transaction after the file is stored commits, then its answer is lost.
    const spy = vi.spyOn(db, 'transaction').mockImplementation(() => {
      const builder = transaction();
      const execute = builder.execute.bind(builder);
      return Object.assign(builder, {
        execute: async (work: Parameters<typeof execute>[0]) => {
          const result = await execute(work);
          if (stored && !lost) {
            lost = true;
            throw new Error('The connection dropped after the commit.');
          }
          return result;
        },
      });
    });
    let flags: string[] = [];
    try {
      const someone = await freshStudent();
      await call('POST', '/api/me/privacy/consents', someone.cookie, {
        purpose: 'selfie_attendance',
        on: true,
      });
      const { window } = await open(await session());
      const selfie = (
        await sharp({ create: { width: 480, height: 640, channels: 3, background: '#7a6' } })
          .jpeg()
          .toBuffer()
      ).toString('base64');
      flags = (
        await scan(someone.cookie, someone.device, (await codeNow(window)).qr, { selfie })
      ).json<{ flags: string[] }>().flags;
    } finally {
      spy.mockRestore();
      putSpy.mockRestore();
      await clear('attendance.selfie');
    }
    expect(lost).toBe(true);
    expect(flags).not.toContain('no_selfie');
    expect(await app.storage.get(stored)).not.toBeNull();
  });
});

describe('a selfie that could not be kept (audit A93)', () => {
  it('leaves no file behind when its row cannot be saved', async () => {
    await setting('attendance.selfie', true);
    const put = app.storage.put.bind(app.storage);
    const written: string[] = [];
    // The store takes the file; then the database refuses its row (here: its id is already taken).
    const spy = vi.spyOn(app.storage, 'put').mockImplementation(async (key, bytes) => {
      await put(key, bytes);
      const id = /\/selfies\/([^/]+)\//.exec(key)?.[1];
      if (!id) return;
      written.push(key);
      await runWithTenant(a.id, () =>
        db
          .insertInto('media')
          .values({
            id,
            kind: 'selfie',
            byte_size: 1,
            object_key: `${key}.taken`,
            content_type: 'image/jpeg',
            status: 'deleted',
          })
          .execute(),
      );
    });
    try {
      const someone = await freshStudent();
      await call('POST', '/api/me/privacy/consents', someone.cookie, {
        purpose: 'selfie_attendance',
        on: true,
      });
      const { window } = await open(await session());
      const selfie = (
        await sharp({ create: { width: 480, height: 640, channels: 3, background: '#a76' } })
          .jpeg()
          .toBuffer()
      ).toString('base64');
      const scanned = await scan(someone.cookie, someone.device, (await codeNow(window)).qr, {
        selfie,
      });
      expect(scanned.json<{ flags: string[] }>().flags).toContain('no_selfie');
    } finally {
      spy.mockRestore();
      await clear('attendance.selfie');
    }
    expect(written).toHaveLength(1);
    expect(await app.storage.get(written[0] ?? '')).toBeNull();
  });
});
