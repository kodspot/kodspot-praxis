import { describe, expect, it } from 'vitest';
import { formatQuantity, scaleQuantity } from './scaling.ts';

describe('scaleQuantity (J4.2)', () => {
  it('scales in proportion to the number of people', () => {
    expect(scaleQuantity(250, 4, 8)).toBe(500);
    expect(scaleQuantity(250, 4, 2)).toBe(125);
    expect(scaleQuantity(250, 4, 4)).toBe(250);
  });

  it('rounds to three decimals, half away from zero', () => {
    expect(scaleQuantity(1, 3, 1)).toBe(0.333);
    expect(scaleQuantity(2, 3, 1)).toBe(0.667);
    expect(scaleQuantity(0.0025, 1, 1)).toBe(0.003);
  });

  it('never goes below what the column holds, or above its limit', () => {
    expect(scaleQuantity(0.001, 500, 1)).toBe(0.001);
    expect(scaleQuantity(999_999, 1, 500)).toBe(999_999);
  });
});

describe('formatQuantity', () => {
  it('drops trailing zeros', () => {
    expect(formatQuantity(500)).toBe('500');
    expect(formatQuantity(0.5)).toBe('0.5');
    expect(formatQuantity(0.333)).toBe('0.333');
  });
});
