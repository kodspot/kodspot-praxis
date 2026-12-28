import { describe, expect, it } from 'vitest';
import { sessionExpired, sessionLimits, shouldTouch, STAFF_ROLES } from './session-policy.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date('2026-12-04T10:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

describe('session policy', () => {
  it('gives each role its idle and absolute limits', () => {
    expect(sessionLimits(['student'])).toEqual({ idleMs: 7 * DAY, absoluteMs: 30 * DAY });
    expect(sessionLimits(['professor'])).toEqual({ idleMs: 12 * HOUR, absoluteMs: 7 * DAY });
    expect(sessionLimits(['principal'])).toEqual({ idleMs: 12 * HOUR, absoluteMs: 7 * DAY });
    // The roles of Phase 21 and 23 are staff: MFA is required and staff limits apply (audit A83).
    expect(sessionLimits(['stores_manager'])).toEqual({ idleMs: 12 * HOUR, absoluteMs: 7 * DAY });
    expect(sessionLimits(['chef'])).toEqual({ idleMs: 12 * HOUR, absoluteMs: 7 * DAY });
    expect([...STAFF_ROLES].toSorted()).toEqual([
      'chef',
      'principal',
      'professor',
      'stores_manager',
      'super_admin',
    ]);
    expect(sessionLimits(['super_admin'])).toEqual({ idleMs: 30 * 60_000, absoluteMs: 12 * HOUR });
  });

  it('applies the strictest limits when a person has several roles, and student limits with none', () => {
    expect(sessionLimits(['student', 'professor'])).toEqual(sessionLimits(['professor']));
    expect(sessionLimits([])).toEqual(sessionLimits(['student']));
  });

  it('expires on idle time and on absolute age', () => {
    const staff = sessionLimits(['professor']);
    expect(sessionExpired({ created_at: ago(DAY), last_seen_at: ago(11 * HOUR) }, staff, now)).toBe(
      false,
    );
    expect(sessionExpired({ created_at: ago(DAY), last_seen_at: ago(12 * HOUR) }, staff, now)).toBe(
      true,
    );
    expect(
      sessionExpired({ created_at: ago(7 * DAY), last_seen_at: ago(60_000) }, staff, now),
    ).toBe(true);
  });

  it('writes last seen at most once a minute', () => {
    expect(shouldTouch(ago(59_000), now)).toBe(false);
    expect(shouldTouch(ago(60_000), now)).toBe(true);
  });
});
