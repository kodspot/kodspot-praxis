// Session lifetimes per role (SECURITY.md section 3). A person with several roles gets the
// strictest of them.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface SessionLimits {
  idleMs: number;
  absoluteMs: number;
}

const LIMITS: Record<'student' | 'staff' | 'super_admin', SessionLimits> = {
  student: { idleMs: 7 * DAY, absoluteMs: 30 * DAY },
  staff: { idleMs: 12 * HOUR, absoluteMs: 7 * DAY },
  super_admin: { idleMs: 30 * MINUTE, absoluteMs: 12 * HOUR },
};

/** The roles that count as staff: MFA is mandatory for them. */
export const STAFF_ROLES = new Set([
  'principal',
  'professor',
  'stores_manager',
  'chef',
  'super_admin',
]);

export function sessionLimits(roleKeys: readonly string[]): SessionLimits {
  const classes = roleKeys.map((key): keyof typeof LIMITS =>
    key === 'super_admin' ? 'super_admin' : STAFF_ROLES.has(key) ? 'staff' : 'student',
  );
  const applicable = (classes.length ? classes : ['student' as const]).map((c) => LIMITS[c]);
  return {
    idleMs: Math.min(...applicable.map((l) => l.idleMs)),
    absoluteMs: Math.min(...applicable.map((l) => l.absoluteMs)),
  };
}

export function sessionExpired(
  session: { created_at: Date; last_seen_at: Date },
  limits: SessionLimits,
  now: Date,
): boolean {
  return (
    now.getTime() - session.created_at.getTime() >= limits.absoluteMs ||
    now.getTime() - session.last_seen_at.getTime() >= limits.idleMs
  );
}

/** last_seen_at is written at most once a minute, so most requests cost no write. */
export function shouldTouch(lastSeenAt: Date, now: Date): boolean {
  return now.getTime() - lastSeenAt.getTime() >= MINUTE;
}
