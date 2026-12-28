// Announcements (J10): the principal publishes to everyone, a role or a batch; recipients find it in
// their inbox and get a push; the principal sees who has read it; no one outside the audience gets
// it or can fetch it. Push subscriptions: one person per browser, removed on request.
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { QUEUES, runWithTenant, type PushJob } from '@praxis/db';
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
let boss: string;
let otherBoss: string;
let teacher: string;
let inClass: string;
let outOfClass: string;
let pupil: Person;
let stranger: Person;
let batchId = '';
let studentRoleId = '';

type Method = 'GET' | 'POST';
const call = (method: Method, url: string, cookie: string, payload?: object, host = a.host) =>
  app.inject(host, { method, url, cookie, ...(payload ? { payload } : {}) });
const tag = () => randomBytes(3).toString('hex');

interface Inbox {
  items: { id: string; type: string; title: string; body: string; readAt: string | null }[];
  unread: number;
}
const inbox = async (cookie: string) =>
  (await call('GET', '/api/notifications', cookie)).json<Inbox>();
const titles = async (cookie: string) => (await inbox(cookie)).items.map((n) => n.title);

async function publish(audience: object, title = `Notice ${tag()}`) {
  const response = await call('POST', '/api/announcements', boss, {
    title,
    body: 'The kitchen opens at 8:00 on Monday.\nBring your whites.',
    audience,
  });
  return { response, id: response.json<{ id: string }>().id, title };
}

/** A browser's subscription, as the push service gives it. */
function subscription() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString('hex')}`,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
}

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  const [principal, professor, me, other, elsewhere] = await Promise.all([
    newPerson(a, 'principal'),
    newPerson(a, 'professor'),
    newPerson(a, 'student'),
    newPerson(a, 'student'),
    newPerson(b, 'principal'),
  ]);
  pupil = me;
  stranger = other;
  [boss, teacher, otherBoss] = await Promise.all([
    strongSession(app, a, principal),
    strongSession(app, a, professor),
    strongSession(app, b, elsewhere),
  ]);
  [inClass, outOfClass] = await Promise.all([
    signIn(app, a, me).then((s) => s.cookie),
    signIn(app, a, other).then((s) => s.cookie),
  ]);
  const programmeId = (
    await call('POST', '/api/academic/programmes', boss, {
      name: 'Hotel management',
      code: `P-${tag()}`,
      durationSemesters: 6,
    })
  ).json<{ id: string }>().id;
  batchId = (
    await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: `Batch ${tag()}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    })
  ).json<{ id: string }>().id;
  await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: professor.id });
  await runWithTenant(a.id, () =>
    db
      .insertInto('batch_members')
      .values({ batch_id: batchId, user_id: me.id, member_kind: 'student' })
      .execute(),
  );
  const audiences = (await call('GET', '/api/announcements/audiences', boss)).json<{
    roles: { id: string; name: string }[];
    batches: { id: string }[];
  }>();
  studentRoleId = audiences.roles.find((r) => r.name === 'Student')?.id ?? '';
  if (!studentRoleId || !audiences.batches.some((x) => x.id === batchId))
    throw new Error('The audiences are missing the student role or the batch.');
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J10: announcements', () => {
  it('publishes to everyone: each person gets an unread copy and a push is queued (J10.1, J10.2)', async () => {
    const before = (await inbox(inClass)).unread;
    const { response, id, title } = await publish({ type: 'everyone' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ audience: { type: 'everyone' }, read: 0 });
    for (const cookie of [inClass, outOfClass, teacher]) {
      const mine = await inbox(cookie);
      expect(mine.items[0]).toMatchObject({ type: 'announcement', title, readAt: null });
      expect(mine.items[0]?.body).toContain('Bring your whites.');
    }
    expect((await inbox(inClass)).unread).toBe(before + 1);
    // Not the author's own inbox; and the push waits for the worker.
    expect((await inbox(boss)).items.some((n) => n.title === title)).toBe(false);
    const jobs = await app.queue.findJobs<PushJob>(QUEUES.push, {
      data: { announcementId: id },
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.data).toEqual({ tenantId: a.id, announcementId: id });
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('after')
        .where('action', '=', 'announcement.published')
        .where('entity_id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(audit.after).toMatchObject({ title, audience: { type: 'everyone' } });
  });

  it('answers every copy of one form that arrives at the same instant', async () => {
    // Two unique keys hold the id: a save that allows for one of them only fails now and then.
    const principal = await strongSession(app, a, await newPerson(a, 'principal'));
    const clientId = randomUUID();
    const answers = await Promise.all(
      Array.from({ length: 20 }, () =>
        call('POST', '/api/announcements', principal, {
          title: `Together ${clientId}`,
          body: 'Bring aprons.',
          audience: { type: 'everyone' },
          clientId,
        }),
      ),
    );
    expect(answers.map((r) => r.statusCode)).toEqual(Array.from({ length: 20 }, () => 200));
    expect(
      (await inbox(inClass)).items.filter((n) => n.title === `Together ${clientId}`),
    ).toHaveLength(1);
  });

  it('publishes once however often the same form is sent, and never another text under its id (audit A77)', async () => {
    const clientId = randomUUID();
    const send = (body: string, type = 'everyone') =>
      call('POST', '/api/announcements', boss, {
        title: `Once ${clientId}`,
        body,
        audience: { type },
        clientId,
      });
    const answers = await Promise.all([send('Bring aprons.'), send('Bring aprons.')]);
    expect(answers.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await send('Bring aprons.')).json<{ id: string }>().id).toBe(clientId);
    expect((await inbox(inClass)).items.filter((n) => n.title === `Once ${clientId}`)).toHaveLength(
      1,
    );
    expect(
      await app.queue.findJobs<PushJob>(QUEUES.push, { data: { announcementId: clientId } }),
    ).toHaveLength(1);
    const other = await send('Bring knives.');
    expect(other.statusCode).toBe(409);
    expect(other.json<{ error: string }>().error).toBe('already_saved');
  });

  it('reaches only the batch or the role it names (J10.1, J10.5)', async () => {
    const toBatch = await publish({ type: 'batch', batchId });
    const toStudents = await publish({ type: 'role', roleId: studentRoleId });
    // The batch: its student and its professor, not a student of another batch.
    expect(await titles(inClass)).toContain(toBatch.title);
    expect(await titles(teacher)).toContain(toBatch.title);
    expect(await titles(outOfClass)).not.toContain(toBatch.title);
    // The student role: every student, no professor.
    expect(await titles(inClass)).toContain(toStudents.title);
    expect(await titles(outOfClass)).toContain(toStudents.title);
    expect(await titles(teacher)).not.toContain(toStudents.title);
    expect(toBatch.response.json()).toMatchObject({ recipients: 2 });
  });

  it('shows the principal who has read it (J10.3)', async () => {
    const { id, title } = await publish({ type: 'batch', batchId });
    const copy = (await inbox(inClass)).items.find((n) => n.title === title);
    await call('POST', `/api/notifications/${copy?.id}/read`, inClass);
    const one = (await call('GET', `/api/announcements/${id}`, boss)).json<{
      recipients: number;
      read: number;
      readers: { name: string; role: string | null; readAt: string | null }[];
    }>();
    expect(one).toMatchObject({ recipients: 2, read: 1 });
    // Those who read it first: the student did, the professor has not.
    expect(one.readers[0]).toMatchObject({ role: 'Student', readAt: expect.any(String) });
    expect(one.readers[1]).toMatchObject({ role: 'Professor', readAt: null });
    const list = (await call('GET', '/api/announcements', boss)).json<{
      items: { id: string; read: number }[];
    }>();
    expect(list.items.find((x) => x.id === id)?.read).toBe(1);
  });

  it('cannot be fetched by anyone outside the principal, nor from another college (J10.5)', async () => {
    const { id, title } = await publish({ type: 'batch', batchId });
    expect((await inbox(outOfClass)).items.some((n) => n.title === title)).toBe(false);
    for (const cookie of [inClass, outOfClass, teacher]) {
      expect((await call('GET', `/api/announcements/${id}`, cookie)).statusCode).toBe(403);
      expect((await call('GET', '/api/announcements/audiences', cookie)).statusCode).toBe(403);
    }
    expect(
      (await call('GET', `/api/announcements/${id}`, otherBoss, undefined, b.host)).statusCode,
    ).toBe(404);
    expect((await call('GET', '/api/announcements', otherBoss, undefined, b.host)).json()).toEqual({
      items: [],
      capped: false,
    });
    // Only the principal publishes.
    expect(
      (
        await call('POST', '/api/announcements', teacher, {
          title: 'x',
          body: 'y',
          audience: { type: 'everyone' },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('refuses another college’s batch or role, and empty or long text', async () => {
    const inB = (url: string, payload: object) => call('POST', url, otherBoss, payload, b.host);
    const programmeId = (
      await inB('/api/academic/programmes', {
        name: 'Other',
        code: `O-${tag()}`,
        durationSemesters: 6,
      })
    ).json<{ id: string }>().id;
    const otherBatch = (
      await inB('/api/academic/batches', {
        programmeId,
        name: 'Elsewhere',
        startYear: 2026,
        courseEndsOn: '2029-05-31',
      })
    ).json<{ id: string }>().id;
    const otherRole = (
      await call('GET', '/api/announcements/audiences', otherBoss, undefined, b.host)
    ).json<{ roles: { id: string }[] }>().roles[0]?.id;
    expect((await publish({ type: 'batch', batchId: otherBatch })).response.statusCode).toBe(400);
    expect((await publish({ type: 'role', roleId: otherRole })).response.statusCode).toBe(400);
    for (const bad of [
      { title: '', body: 'x', audience: { type: 'everyone' } },
      { title: 't'.repeat(121), body: 'x', audience: { type: 'everyone' } },
      { title: 't', body: 'b'.repeat(2001), audience: { type: 'everyone' } },
      { title: 't', body: 'x', audience: { type: 'batch' } },
    ])
      expect((await call('POST', '/api/announcements', boss, bad)).statusCode).toBe(400);
  });
});

describe('the principal’s list', () => {
  it('shows the newest 100 and says there are more', async () => {
    const c = await newCollege();
    const principal = await newPerson(c, 'principal');
    const cookie = await strongSession(app, c, principal);
    await runWithTenant(c.id, () =>
      db
        .insertInto('announcements')
        .values(
          Array.from({ length: 101 }, (_, i) => ({
            author_id: principal.id,
            title: `Notice ${i}`,
            body: 'Text',
            audience_type: 'everyone',
            published_at: new Date(Date.now() - i * 60_000),
          })),
        )
        .execute(),
    );
    const list = (await call('GET', '/api/announcements', cookie, undefined, c.host)).json<{
      items: { title: string }[];
      capped: boolean;
    }>();
    expect(list.items).toHaveLength(100);
    expect(list.items[0]?.title).toBe('Notice 0');
    expect(list.capped).toBe(true);
  });
});

describe('push subscriptions (J10.2, J10.4)', () => {
  it('gives browsers the key to subscribe with', async () => {
    const { publicKey } = (await call('GET', '/api/push/key', inClass)).json<{
      publicKey: string | null;
    }>();
    expect(publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
  });

  it('keeps one person per browser, and forgets a browser on request', async () => {
    const browser = subscription();
    const rows = () =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('push_subscriptions')
          .select('user_id')
          .where('endpoint', '=', browser.endpoint)
          .execute(),
      );
    expect((await call('POST', '/api/push/subscriptions', inClass, browser)).statusCode).toBe(200);
    // The same again changes nothing; another person subscribing on that browser takes it over.
    await call('POST', '/api/push/subscriptions', inClass, browser);
    expect(await rows()).toEqual([{ user_id: pupil.id }]);
    await call('POST', '/api/push/subscriptions', outOfClass, browser);
    expect(await rows()).toEqual([{ user_id: stranger.id }]);
    // Removing is for one's own only, and nothing of it is kept.
    await call('POST', '/api/push/subscriptions/remove', inClass, { endpoint: browser.endpoint });
    expect(await rows()).toHaveLength(1);
    await call('POST', '/api/push/subscriptions/remove', outOfClass, {
      endpoint: browser.endpoint,
    });
    expect(await rows()).toEqual([]);
  });

  it('ends with the sign-in it was made in, however that ends', async () => {
    const someone = await newPerson(a, 'student');
    const cookie = (await signIn(app, a, someone)).cookie;
    const browser = subscription();
    await call('POST', '/api/push/subscriptions', cookie, browser);
    const count = () =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('push_subscriptions')
          .select('id')
          .where('endpoint', '=', browser.endpoint)
          .execute()
          .then((x) => x.length),
      );
    expect(await count()).toBe(1);
    // Signed out on this phone, even without the app's own clean-up.
    expect((await call('POST', '/api/auth/sign-out', cookie)).statusCode).toBe(200);
    expect(await count()).toBe(0);
    // Signed in on two phones; "sign out everywhere else" from the second ends the first's.
    const first = (await signIn(app, a, someone)).cookie;
    await call('POST', '/api/push/subscriptions', first, browser);
    expect(await count()).toBe(1);
    const second = await signIn(app, a, someone);
    expect((await call('POST', '/api/me/sessions/sign-out-others', second.cookie)).statusCode).toBe(
      200,
    );
    expect(await count()).toBe(0);
  });

  it('keeps a person to their newest 5 browsers', async () => {
    const browsers = Array.from({ length: 6 }, () => subscription());
    for (const browser of browsers) await call('POST', '/api/push/subscriptions', inClass, browser);
    const kept = await runWithTenant(a.id, () =>
      db
        .selectFrom('push_subscriptions')
        .select('endpoint')
        .where('user_id', '=', pupil.id)
        .execute(),
    );
    expect(kept.map((s) => s.endpoint).toSorted()).toEqual(
      browsers
        .slice(1)
        .map((s) => s.endpoint)
        .toSorted(),
    );
  });

  it('refuses a plain-http endpoint or malformed keys', async () => {
    const browser = subscription();
    for (const bad of [
      { ...browser, endpoint: 'http://push.example.com/x' },
      { ...browser, endpoint: browser.endpoint.replace('https', 'HTTPS') },
      { ...browser, keys: { ...browser.keys, p256dh: 'short' } },
      { ...browser, keys: { ...browser.keys, auth: '' } },
      // 65 bytes that are not a point on the curve: no push could ever be encrypted for it.
      { ...browser, keys: { ...browser.keys, p256dh: `B${'A'.repeat(86)}` } },
      // Only the browsers' own push services: never an address of the user's choosing (SSRF).
      { ...browser, endpoint: 'https://127.0.0.1/push' },
      { ...browser, endpoint: 'https://push.example.com/send/x' },
      { ...browser, endpoint: 'https://fcm.googleapis.com.evil.example/x' },
    ])
      expect((await call('POST', '/api/push/subscriptions', inClass, bad)).statusCode).toBe(400);
  });
});
