// Web push for announcements (J10.2, ADR-0019). Each recipient's browsers get the title and a link
// to the inbox, encrypted for that browser and signed with the college's VAPID key. The inbox is
// the record; a push is best effort.
import type { Db, VapidKeys } from '@praxis/db';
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
export async function pushAnnouncement(deps: PushDeps, announcementId: string): Promise<void> {
  const rows = await deps.db
    .selectFrom('notifications as n')
    .innerJoin('push_subscriptions as s', 's.user_id', 'n.user_id')
    .innerJoin('users as u', 'u.id', 'n.user_id')
    .select([
      'n.id as notificationId',
      'n.title',
      's.id as subscriptionId',
      's.endpoint',
      's.p256dh',
      's.auth',
    ])
    .where('n.source_announcement_id', '=', announcementId)
    .where('n.pushed_at', 'is', null)
    .where('n.read_at', 'is', null)
    .where('s.revoked_at', 'is', null)
    // Blocked or leaving since it was published: the inbox copy stays, no push.
    .where('u.status', 'in', ['invited', 'active'])
    .execute();
  const outcomes = new Map<string, Outcome[]>();
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    await Promise.all(
      rows.slice(i, i + AT_ONCE).map(async (row) => {
        const outcome = await pushOne(deps, row);
        outcomes.set(row.notificationId, [...(outcomes.get(row.notificationId) ?? []), outcome]);
        if (outcome === 'sent')
          await deps.db
            .updateTable('push_subscriptions')
            .set({ last_pushed_at: new Date() })
            .where('id', '=', row.subscriptionId)
            .execute();
        // The browser unsubscribed or the push service forgot it: never again.
        if (outcome === 'gone')
          await deps.db
            .updateTable('push_subscriptions')
            .set({ revoked_at: new Date() })
            .where('id', '=', row.subscriptionId)
            .where('revoked_at', 'is', null)
            .execute();
      }),
    );
  }
  const done: string[] = [];
  let waiting = 0;
  for (const [notificationId, results] of outcomes) {
    if (results.includes('sent') || !results.includes('busy')) done.push(notificationId);
    else waiting += 1;
  }
  if (done.length > 0)
    await deps.db
      .updateTable('notifications')
      .set({ pushed_at: new Date() })
      .where('id', 'in', done)
      .execute();
  if (waiting > 0) throw new Error(`${waiting} recipients not reached yet`);
}

async function pushOne(
  deps: PushDeps,
  row: { title: string; endpoint: string; p256dh: string; auth: string },
): Promise<Outcome> {
  // Only the title and where to go: nothing else leaves for the push service (ADR-0019).
  const payload = JSON.stringify({ title: row.title, link: '/inbox' });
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
