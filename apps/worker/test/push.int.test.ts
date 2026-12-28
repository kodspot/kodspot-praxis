// The push job (J10.2, ADR-0019): each recipient's browsers get the title and the inbox link only,
// encrypted so only that browser can read it and signed with the college's key; a browser the push
// service has forgotten is dropped; a busy push service is tried again for those not yet reached;
// someone who already read it in the app gets no push.
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { createDb, runWithTenant, vapidKeys, type Db } from '@praxis/db';
import ece from 'http_ece';
import { afterAll, describe, expect, it } from 'vitest';
import type { RequestDetails } from 'web-push';
import { pushAnnouncement, pushNotifications } from '../src/push.ts';

function testUrl(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run the tests through \`pnpm test:int\`.`);
  return value;
}

const db: Db = createDb(testUrl('TEST_DATABASE_URL_APP'), { max: 2 });
const platform: Db = createDb(testUrl('TEST_DATABASE_URL_PLATFORM'), { max: 1 });
afterAll(() => Promise.all([db.destroy(), platform.destroy()]));

const vapid = vapidKeys({ APP_ENV: 'local', AUTH_SECRET: 'x'.repeat(32) });
if (!vapid) throw new Error('no keys');

/** A browser: its own key pair and auth secret, as the push service's subscription gives them. */
function browser() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = randomBytes(16);
  return {
    ecdh,
    authSecret,
    endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: authSecret.toString('base64url'),
  };
}
type Browser = ReturnType<typeof browser>;

async function college() {
  const slug = `p-${randomUUID().slice(0, 8)}`;
  const { id } = await platform
    .insertInto('tenants')
    .values({ name: `Synthetic College ${slug}`, short_name: slug, slug })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** An announcement with one inbox copy per person, and each person's browsers. */
async function announce(tenantId: string, people: Browser[][], title = 'Kitchen opens at 8') {
  return runWithTenant(tenantId, async () => {
    const author = await db
      .insertInto('users')
      .values({ email: `${randomUUID()}@example.com`, name: 'Synthetic Principal' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const announcement = await db
      .insertInto('announcements')
      .values({ author_id: author.id, title, body: 'Body text', audience_type: 'everyone' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const notifications: string[] = [];
    for (const browsers of people) {
      const person = await db
        .insertInto('users')
        .values({ email: `${randomUUID()}@example.com`, name: 'Synthetic Student' })
        .returning('id')
        .executeTakeFirstOrThrow();
      const copy = await db
        .insertInto('notifications')
        .values({
          user_id: person.id,
          type: 'announcement',
          title,
          body: 'Body text',
          source_announcement_id: announcement.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      notifications.push(copy.id);
      // Each browser subscribed while signed in; the subscription lives as long as that sign-in.
      for (const b of browsers) {
        const session = await db
          .insertInto('auth_sessions')
          .values({
            user_id: person.id,
            token: randomUUID(),
            expires_at: new Date(Date.now() + 86_400_000),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await db
          .insertInto('push_subscriptions')
          .values({
            user_id: person.id,
            session_id: session.id,
            endpoint: b.endpoint,
            p256dh: b.p256dh,
            auth: b.auth,
          })
          .execute();
      }
    }
    return { announcementId: announcement.id, notifications };
  });
}

/** A fake push service: answers each endpoint as told, keeps what it was sent. */
function pushService(answers: Record<string, number> = {}) {
  const sent: RequestDetails[] = [];
  return {
    sent,
    send: async (request: RequestDetails) => {
      sent.push(request);
      return answers[request.endpoint] ?? 201;
    },
  };
}

const read = (b: Browser, request: RequestDetails | undefined) =>
  JSON.parse(
    ece
      .decrypt(request?.body ?? Buffer.alloc(0), {
        version: 'aes128gcm',
        privateKey: b.ecdh,
        authSecret: b.authSecret,
      })
      .toString(),
  ) as unknown;

const state = (tenantId: string, ids: string[]) =>
  runWithTenant(tenantId, () =>
    db
      .selectFrom('notifications')
      .select(['id', 'pushed_at'])
      .where('id', 'in', ids)
      .execute()
      .then((rows) => ids.map((id) => rows.find((r) => r.id === id)?.pushed_at ?? null)),
  );

describe('pushNotifications (Phase 17d)', () => {
  it('pushes only the chosen inbox entries, each to its own person', async () => {
    const tenantId = await college();
    const [first, second] = [browser(), browser()];
    const { notifications } = await announce(tenantId, [[first], [second]], 'A request');
    const service = pushService();
    await runWithTenant(tenantId, () =>
      pushNotifications(
        { db, vapid, send: service.send },
        { notificationIds: [notifications[0] ?? ''] },
      ),
    );
    expect(service.sent.map((r) => r.endpoint)).toEqual([first.endpoint]);
    expect(read(first, service.sent[0])).toEqual({ title: 'A request', link: '/inbox' });
    const [pushed, waiting] = await state(tenantId, notifications);
    expect(pushed).toEqual(expect.any(Date));
    expect(waiting).toBeNull();
  });
});

describe('pushAnnouncement', () => {
  it('sends each browser only the title and the inbox link, readable by that browser alone', async () => {
    const tenantId = await college();
    const [phone, laptop] = [browser(), browser()];
    const { announcementId, notifications } = await announce(tenantId, [[phone, laptop], []]);
    const service = pushService();
    await runWithTenant(tenantId, () =>
      pushAnnouncement({ db, vapid, send: service.send }, announcementId),
    );
    expect(service.sent.map((r) => r.endpoint).toSorted()).toEqual(
      [phone.endpoint, laptop.endpoint].toSorted(),
    );
    const toPhone = service.sent.find((r) => r.endpoint === phone.endpoint);
    expect(read(phone, toPhone)).toEqual({ title: 'Kitchen opens at 8', link: '/inbox' });
    expect(() => read(laptop, toPhone)).toThrow(/authenticate/);
    expect(toPhone?.headers).toMatchObject({
      'Content-Encoding': 'aes128gcm',
      TTL: 86_400,
      Authorization: expect.stringMatching(new RegExp(`^vapid t=.+, k=${vapid.publicKey}$`)),
    });
    // The person with a browser is marked pushed; the one without stays unpushed.
    const [withBrowser, without] = await state(tenantId, notifications);
    expect(withBrowser).toEqual(expect.any(Date));
    expect(without).toBeNull();
    // Running again sends nothing more.
    const again = pushService();
    await runWithTenant(tenantId, () =>
      pushAnnouncement({ db, vapid, send: again.send }, announcementId),
    );
    expect(again.sent).toHaveLength(0);
  });

  it('drops a browser the push service has forgotten, and retries only those it was busy for', async () => {
    const tenantId = await college();
    const [gone, busy, fine] = [browser(), browser(), browser()];
    const { announcementId, notifications } = await announce(tenantId, [[gone], [busy], [fine]]);
    const service = pushService({ [gone.endpoint]: 410, [busy.endpoint]: 503 });
    await expect(
      runWithTenant(tenantId, () =>
        pushAnnouncement({ db, vapid, send: service.send }, announcementId),
      ),
    ).rejects.toThrow(/1 recipients not reached/);
    const left = await runWithTenant(tenantId, () =>
      db.selectFrom('push_subscriptions').select(['endpoint', 'last_pushed_at']).execute(),
    );
    // The forgotten browser's row is deleted (ADR-0019: no revoked rows kept).
    expect(left.some((s) => s.endpoint === gone.endpoint)).toBe(false);
    expect(left.find((s) => s.endpoint === fine.endpoint)?.last_pushed_at).toEqual(
      expect.any(Date),
    );
    const [first, second, third] = await state(tenantId, notifications);
    expect(first).toEqual(expect.any(Date));
    expect(second).toBeNull();
    expect(third).toEqual(expect.any(Date));
    // The retry goes to the busy one only.
    const retry = pushService();
    await runWithTenant(tenantId, () =>
      pushAnnouncement({ db, vapid, send: retry.send }, announcementId),
    );
    expect(retry.sent.map((r) => r.endpoint)).toEqual([busy.endpoint]);
  });

  it('drops a browser whose key cannot be used, and still reaches everyone else', async () => {
    const tenantId = await college();
    const [broken, fine] = [browser(), browser()];
    // Stored before the API checked keys: 65 bytes, not a point on the curve.
    broken.p256dh = `B${'A'.repeat(86)}`;
    const { announcementId, notifications } = await announce(tenantId, [[broken], [fine]]);
    const service = pushService();
    await runWithTenant(tenantId, () =>
      pushAnnouncement({ db, vapid, send: service.send }, announcementId),
    );
    expect(service.sent.map((r) => r.endpoint)).toEqual([fine.endpoint]);
    const left = await runWithTenant(tenantId, () =>
      db.selectFrom('push_subscriptions').select('endpoint').execute(),
    );
    expect(left.map((s) => s.endpoint)).toEqual([fine.endpoint]);
    const [first, second] = await state(tenantId, notifications);
    expect(first).toEqual(expect.any(Date));
    expect(second).toEqual(expect.any(Date));
  });

  it('pushes nothing, and drops the browser, when a staff sign-in has been idle for 12 hours', async () => {
    const tenantId = await college();
    const [idle, fresh] = [browser(), browser()];
    const { announcementId } = await announce(tenantId, [[idle], [fresh]]);
    await runWithTenant(tenantId, async () => {
      const role = await db
        .insertInto('roles')
        .values({ key: 'professor', name: 'Professor', is_system: true })
        .returning('id')
        .executeTakeFirstOrThrow();
      const owner = await db
        .selectFrom('push_subscriptions')
        .select(['user_id', 'session_id'])
        .where('endpoint', '=', idle.endpoint)
        .executeTakeFirstOrThrow();
      await db
        .insertInto('user_roles')
        .values({ user_id: owner.user_id, role_id: role.id })
        .execute();
      // Better Auth's own expiry is days away; the app's staff limit (12 hours idle) has passed.
      await db
        .updateTable('auth_sessions')
        .set({ last_seen_at: new Date(Date.now() - 13 * 3_600_000) })
        .where('id', '=', owner.session_id)
        .execute();
    });
    const service = pushService();
    await runWithTenant(tenantId, () =>
      pushAnnouncement({ db, vapid, send: service.send }, announcementId),
    );
    expect(service.sent.map((r) => r.endpoint)).toEqual([fresh.endpoint]);
    const left = await runWithTenant(tenantId, () =>
      db.selectFrom('push_subscriptions').select('endpoint').execute(),
    );
    expect(left.map((s) => s.endpoint)).toEqual([fresh.endpoint]);
  });

  it('fails the job on a fault of our own settings, and drops no one', async () => {
    const tenantId = await college();
    const phone = browser();
    const { announcementId, notifications } = await announce(tenantId, [[phone]]);
    const service = pushService();
    await expect(
      runWithTenant(tenantId, () =>
        pushAnnouncement(
          { db, vapid: { ...vapid, subject: 'https://bad host' }, send: service.send },
          announcementId,
        ),
      ),
    ).rejects.toThrow(/subject|URL/i);
    expect(service.sent).toHaveLength(0);
    const left = await runWithTenant(tenantId, () =>
      db.selectFrom('push_subscriptions').select('endpoint').execute(),
    );
    expect(left.map((s) => s.endpoint)).toEqual([phone.endpoint]);
    expect(await state(tenantId, notifications)).toEqual([null]);
  });

  it('pushes nothing to a browser whose sign-in has expired', async () => {
    const tenantId = await college();
    const phone = browser();
    const { announcementId } = await announce(tenantId, [[phone]]);
    await runWithTenant(tenantId, () =>
      db
        .updateTable('auth_sessions')
        .set({ expires_at: new Date(Date.now() - 1000) })
        .where('id', 'in', (eb) =>
          eb
            .selectFrom('push_subscriptions')
            .select('session_id')
            .where('endpoint', '=', phone.endpoint),
        )
        .execute(),
    );
    const service = pushService();
    await runWithTenant(tenantId, () =>
      pushAnnouncement({ db, vapid, send: service.send }, announcementId),
    );
    expect(service.sent).toHaveLength(0);
  });

  it('pushes nothing to someone who has already read it in the app, or was blocked since', async () => {
    const tenantId = await college();
    const [phone, blockedPhone] = [browser(), browser()];
    const { announcementId, notifications } = await announce(tenantId, [[phone], [blockedPhone]]);
    await runWithTenant(tenantId, () =>
      db
        .updateTable('users')
        .set({ status: 'blocked' })
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('notifications as n')
              .select('n.id')
              .whereRef('n.user_id', '=', 'users.id')
              .where('n.id', '=', notifications[1] ?? ''),
          ),
        )
        .execute(),
    );
    await runWithTenant(tenantId, () =>
      db
        .updateTable('notifications')
        .set({ read_at: new Date() })
        .where('id', '=', notifications[0] ?? '')
        .execute(),
    );
    const service = pushService();
    await runWithTenant(tenantId, () =>
      pushAnnouncement({ db, vapid, send: service.send }, announcementId),
    );
    expect(service.sent).toHaveLength(0);
  });
});

describe('a push job stopped part way (audit A86)', () => {
  it('has marked everyone already reached, so a retry after a kill sends them nothing again', async () => {
    const tenantId = await college();
    const people = Array.from({ length: 12 }, () => [browser()]);
    const { announcementId, notifications } = await announce(tenantId, people);
    // The second group of browsers never answers: the worker is killed while it waits, so
    // nothing after this point runs (no finally).
    const { promise: hung, resolve: release } = Promise.withResolvers<number>();
    const { promise: waiting, resolve: allWaiting } = Promise.withResolvers<void>();
    let calls = 0;
    const send = () => {
      calls += 1;
      if (calls <= 10) return Promise.resolve(201);
      if (calls === 12) allWaiting();
      return hung;
    };
    const job = runWithTenant(tenantId, () =>
      pushAnnouncement({ db, vapid, send }, announcementId),
    );
    await waiting;
    const marked = (await state(tenantId, notifications)).filter((at) => at !== null);
    release(201);
    await job;
    expect(marked).toHaveLength(10);
  });
});
