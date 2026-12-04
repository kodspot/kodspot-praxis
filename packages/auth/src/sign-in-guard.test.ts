import { describe, expect, it } from 'vitest';
import {
  afterFailure,
  delayMs,
  emailHash,
  isLocked,
  LOCK_MS,
  WINDOW_MS,
  type Attempts,
} from './sign-in-guard.ts';

const t0 = new Date('2026-12-04T10:00:00Z');
const at = (ms: number) => new Date(t0.getTime() + ms);

function fail(times: number, start = t0, gapMs = 1_000, previous?: Attempts): Attempts {
  let attempts = previous;
  for (let i = 0; i < times; i++)
    attempts = afterFailure(attempts, new Date(start.getTime() + i * gapMs));
  if (!attempts) throw new Error('no attempts');
  return attempts;
}

describe('sign-in guard', () => {
  it('waits nothing for two failures, then doubles from 1 s up to 8 s', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => delayMs(n ? fail(n) : undefined))).toEqual([
      0, 0, 1000, 2000, 4000, 8000, 8000,
    ]);
  });

  it('locks after 5 failures within 15 minutes, until the window ends', () => {
    const four = fail(4);
    expect(isLocked(four, at(4_000))).toBe(false);
    const five = fail(5);
    expect(five.locked_until).toEqual(at(WINDOW_MS));
    expect(isLocked(five, at(WINDOW_MS - 1))).toBe(true);
    expect(isLocked(five, at(WINDOW_MS))).toBe(false);
  });

  it('starts a new window after 15 minutes, so spread-out failures do not lock early', () => {
    const spread = fail(6, t0, 4 * 60_000); // one failure every 4 minutes
    expect(spread.window_failures).toBe(2);
    expect(spread.locked_until).toBeNull();
  });

  it('locks for 15 minutes after 10 failures without a success', () => {
    const ten = fail(10, t0, 4 * 60_000);
    const last = at(9 * 4 * 60_000);
    expect(ten.consecutive_failures).toBe(10);
    expect(ten.locked_until).toEqual(new Date(last.getTime() + LOCK_MS));
  });

  it('hashes the email the same whatever its case or spaces', () => {
    expect(emailHash(' Asha@Example.com ').equals(emailHash('asha@example.com'))).toBe(true);
  });
});
