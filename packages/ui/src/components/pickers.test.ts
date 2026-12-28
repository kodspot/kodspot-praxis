import { expect, it } from 'vitest';
import { plusMonths, weeksOf } from './pickers.tsx';

it('draws a month as whole weeks from Monday', () => {
  const december = weeksOf('2026-12-28');
  expect(december[0]).toEqual([
    null,
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
  ]);
  expect(december.at(-1)).toEqual([
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    null,
    null,
    null,
  ]);
  // Four weeks exactly, and a leap year.
  expect(weeksOf('2027-02-10')).toHaveLength(4);
  expect(weeksOf('2028-02-01').flat().filter(Boolean)).toHaveLength(29);
});

it('moves by months to the last day of a shorter one', () => {
  expect(plusMonths('2026-01-31', 1)).toBe('2026-02-28');
  expect(plusMonths('2026-12-31', 2)).toBe('2027-02-28');
  expect(plusMonths('2028-02-29', -12)).toBe('2027-02-28');
});
