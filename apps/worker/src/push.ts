// Web push for announcements (J10.2, ADR-0019). Each recipient's browsers get the title and a link
// to the inbox, encrypted for that browser and signed with the server's VAPID key. The inbox is
// the record; a push is best effort.
import { sessionExpired, sessionLimits } from '@praxis/auth/session-policy';
import { isP256Point, sql, type Db, type VapidKeys } from '@praxis/db';
import { isPushEndpoint } from '@praxis/shared';
import { generateRequestDetails, type RequestDetails } from 'web-push';

/** Sends one request to a push service and gives back the HTTP status. */
export type PushSend = (request: RequestDetails) => Promise<number>;

export interface PushDeps {
  db: Db;
  vapid: VapidKeys;
  send: PushSend;
}

export const sendWithFetch: PushSend = async (request) =>
  (
    await fetch(request.endpoint, {
      method: request.method,
      headers: Object.fromEntries(
        Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
      ),
      body: request.body ? new Uint8Array(request.body) : null,
      signal: AbortSignal.timeout(10_000),
      // A push service answers; it never sends us elsewhere (SSRF).
      redirect: 'error',
    })
  ).status;

/** At most this many requests to push services at once. */
const AT_ONCE = 10;
/** A push service keeps an undelivered message this long (a phone that is off). */
const TTL_SECONDS = 24 * 60 * 60;

type Outcome = 'sent' | 'gone' | 'refused' | 'busy';

/**
 * Pushes an announcement to every recipient who has neither had it pushed nor read it yet. A
 * person counts as pushed once one of their browsers took it, or none is left to try. Throws when
 * a push service was busy for someone none of whose browsers took it, so the job is tried again
 * for them only.
 */
export function pushAnnouncement(deps: PushDeps, announcementId: string): Promise<void> {
  return pushNotifications(deps, { announcementId });
}

/**
 * The same for chosen inbox entries (Phase 17c: a request to change an attendance phone, and its
 * answer), each to its own person.
 */
export async function pushNotifications(
  deps: PushDeps,
  target: { announcementId: string } | { notificationIds: string[] },
): Promise<void> {
  if ('notificationIds' in target && target.notificationIds.length === 0) return;
  const rows = await deps.db
    .selectFrom('notifications as n')
    .innerJoin('push_subscriptions as s', 's.user_id', 'n.user_id')
    .innerJoin('users as u', 'u.id', 'n.user_id')
    .innerJoin('auth_sessions as a', 'a.id', 's.session_id')
    .select([
      'n.id as notificationId',
      'n.title',
      's.id as subscriptionId',
      's.endpoint',
      's.p256dh',
      's.auth',
      'a.created_at as signedInAt',
      'a.last_seen_at as lastSeenAt',
      sql<string[]>`array(
        select r.key from user_roles ur join roles r on r.id = ur.role_id
        where ur.user_id = u.id and (ur.valid_until is null or ur.valid_until > now()))`.as(
        'roles',
      ),
    ])
    .where((eb) =>
      'announcementId' in target
        ? eb('n.source_announcement_id', '=', target.announcementId)
        : eb('n.id', 'in', target.notificationIds),
    )
    .where('n.pushed_at', 'is', null)
    .where('n.read_at', 'is', null)
    // Blocked or leaving since it was published: the inbox copy stays, no push.
    .where('u.status', 'in', ['invited', 'active'])
    // Only browsers still signed in: an expired sign-in no longer gets this person's titles. The
    // app's own limits by role (idle and total) are checked below, as the API checks them.
    .where('a.expires_at', '>', new Date())
    .orderBy('n.id')
    .orderBy('s.id')
    .execute();
  const outcomes = new Map<string, Outcome[]>();
  try {
    for (let i = 0; i < rows.length; i += AT_ONCE) {
      await Promise.all(
        rows.slice(i, i + AT_ONCE).map(async (row) => {
          const signedOut = sessionExpired(
            { created_at: row.signedInAt, last_seen_at: row.lastSeenAt },
            sessionLimits(row.roles),
            new Date(),
          );
          const outcome = signedOut ? 'gone' : await pushOne(deps, row);
          outcomes.set(row.notificationId, [...(outcomes.get(row.notificationId) ?? []), outcome]);
          if (outcome === 'sent') {
            // Marked as it is sent (audit A86): a worker killed part way (a deploy) leaves those
            // already reached marked, and its retry does not push to them again.
            await deps.db
              .updateTable('notifications')
              .set({ pushed_at: new Date() })
              .where('id', '=', row.notificationId)
              .where('pushed_at', 'is', null)
              .execute();
            await deps.db
              .updateTable('push_subscriptions')
              .set({ last_pushed_at: new Date() })
              .where('id', '=', row.subscriptionId)
              .execute();
          }
          // Unsubscribed, forgotten by the push service, or unusable: never again.
          if (outcome === 'gone')
            await deps.db
              .deleteFrom('push_subscriptions')
              .where('id', '=', row.subscriptionId)
              .execute();
        }),
      );
    }
  } finally {
    // Those none of whose browsers is left to try are marked too, even if something above failed.
    await markPushed(deps.db, outcomes);
  }
  const waiting = [...outcomes.values()].filter((r) => !r.includes('sent') && r.includes('busy'));
  if (waiting.length > 0) throw new Error(`${waiting.length} recipients not reached yet`);
}

/** A person counts as pushed once one of their browsers took it, or none is left to try. */
async function markPushed(db: Db, outcomes: Map<string, Outcome[]>): Promise<void> {
  const done = [...outcomes]
    .filter(([, results]) => results.includes('sent') || !results.includes('busy'))
    .map(([notificationId]) => notificationId);
  if (done.length > 0)
    await db
      .updateTable('notifications')
      .set({ pushed_at: new Date() })
      .where('id', 'in', done)
      .execute();
}

async function pushOne(
  deps: PushDeps,
  row: { title: string; endpoint: string; p256dh: string; auth: string },
): Promise<Outcome> {
  // Only the title and where to go: nothing else leaves for the push service (ADR-0019).
  const payload = JSON.stringify({ title: row.title, link: '/inbox' });
  // The subscription's own faults (stored before today's checks, or broken since): not one of the
  // push services, or a key no message can be encrypted for. Dropped, so it holds up no one else.
  if (!isPushEndpoint(row.endpoint) || !isP256Point(row.p256dh)) return 'gone';
  // Anything else that stops a request being built is ours (the VAPID settings): it fails the
  // job, and no one's subscription is touched.
  const request = generateRequestDetails(
    { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
    payload,
    { vapidDetails: deps.vapid, TTL: TTL_SECONDS, urgency: 'normal' },
  );
  let status: number;
  try {
    status = await deps.send(request);
  } catch {
    return 'busy';
  }
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'gone';
  if (status === 429 || status >= 500) return 'busy';
  // Any other answer will not change on a retry (a bad key, a payload refused).
  return 'refused';
}
