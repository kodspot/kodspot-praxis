import { describe, expect, it } from 'vitest';
import { dateLabel } from './dates.ts';

describe('dateLabel', () => {
  it('writes a college day as on the sheet', () => {
    expect(dateLabel('2026-11-30')).toBe('30-Nov-2026');
    expect(dateLabel('2027-01-05')).toBe('05-Jan-2027');
  });
  it('ignores a time part, and leaves anything it cannot read as it is', () => {
    expect(dateLabel('2026-12-07T10:00:00Z')).toBe('07-Dec-2026');
    expect(dateLabel('soon')).toBe('soon');
  });
});
