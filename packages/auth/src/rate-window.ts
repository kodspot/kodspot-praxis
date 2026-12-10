// How the auth library's per-address limits count (SECURITY.md section 6). Its own memory store
// starts the window again at every request it allows, so the count of "200 in 15 minutes" never
// cleared while people kept signing in: a college in steady use behind its one address would be
// locked out for 15 minutes at every 200th sign-in (found 10 Dec 2026). Here a window starts at
// its first request and ends on time.

const MAX_KEYS = 100_000;
// shortcut: counts in this process only, as the library's did; one API process per environment
// today. Move to Postgres or Valkey with a second one (ARCHITECTURE.md scale path).
const windows = new Map<string, { count: number; endsAt: number }>();

/** Counts one request against `key` (the address and the path), and says whether it may pass. */
export async function consume(
  key: string,
  rule: { window: number; max: number },
): Promise<{ allowed: boolean; retryAfter: number | null }> {
  const now = Date.now();
  const open = windows.get(key);
  if (open && now < open.endsAt) {
    if (open.count >= rule.max)
      return { allowed: false, retryAfter: Math.ceil((open.endsAt - now) / 1000) };
    open.count += 1;
    return { allowed: true, retryAfter: null };
  }
  // A new window: first drop those that have ended, and past the cap the oldest.
  for (const [other, { endsAt }] of windows) if (now >= endsAt) windows.delete(other);
  for (const oldest of windows.keys()) {
    if (windows.size < MAX_KEYS) break;
    windows.delete(oldest);
  }
  windows.set(key, { count: 1, endsAt: now + rule.window * 1000 });
  return { allowed: true, retryAfter: null };
}
