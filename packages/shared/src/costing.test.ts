import { describe, expect, it } from 'vitest';
import {
  formatRupees,
  lineCost,
  perPortionPaise,
  roundPack,
  rupeesToPaise,
  sheetCost,
  type CostLine,
  type CostUnit,
} from './costing.ts';

const units = new Map<string, CostUnit>([
  ['g', { dimension: 'mass', toBaseFactor: 1 }],
  ['kg', { dimension: 'mass', toBaseFactor: 1000 }],
  ['ml', { dimension: 'volume', toBaseFactor: 1 }],
  ['l', { dimension: 'volume', toBaseFactor: 1000 }],
  ['pc', { dimension: 'count', toBaseFactor: 1 }],
  ['dozen', { dimension: 'count', toBaseFactor: 12 }],
  ['tsp', { dimension: 'volume', toBaseFactor: 4.928922 }],
]);
const line = (
  quantity: number | null,
  unitId: string | null,
  pricePaise: number | null,
  per = 1,
  perUnit = unitId ?? 'g',
  unpriced = false,
): CostLine => ({
  quantity,
  unitId,
  rate: pricePaise === null ? null : { pricePaise, quantity: per, unitId: perUnit },
  unpriced,
});
const paise = (l: CostLine) => {
  const c = lineCost(l, units);
  return c.kind === 'costed' ? c.paise : c.kind;
};

describe('lineCost', () => {
  it('prices a pack: ₹95 for 200 g', () => {
    expect(paise(line(2000, 'g', 9500, 200, 'g'))).toBe(95_000);
    expect(paise(line(1.5, 'kg', 9500, 200, 'g'))).toBe(71_250);
  });
  it('converts within a dimension: litres and millilitres, pieces and dozens', () => {
    expect(paise(line(750, 'ml', 12_000, 1, 'l'))).toBe(9000);
    expect(paise(line(18, 'pc', 6000, 1, 'dozen'))).toBe(9000);
    expect(paise(line(2, 'dozen', 600, 1, 'pc'))).toBe(14_400);
  });
  it('rounds half up to a whole paisa, once per line', () => {
    expect(paise(line(1, 'g', 100, 3, 'g'))).toBe(33);
    expect(paise(line(2, 'g', 100, 3, 'g'))).toBe(67);
    expect(paise(line(1, 'g', 1, 2, 'g'))).toBe(1);
    expect(paise(line(0.333, 'kg', 9999, 1, 'kg'))).toBe(3330);
  });
  it('is exact where binary fractions are not', () => {
    // 0.1 + 0.2 style: 0.3 kg at ₹10 per 0.1 kg is ₹30 exactly.
    expect(paise(line(0.3, 'kg', 1000, 0.1, 'kg'))).toBe(3000);
    expect(paise(line(1, 'tsp', 4929, 4.928922, 'ml'))).toBe(4929);
  });
  it('says why a line is not costed', () => {
    expect(paise(line(2, 'pc', 9500, 1, 'kg'))).toBe('unit_mismatch');
    expect(paise(line(null, null, 9500))).toBe('no_quantity');
    expect(paise(line(5, 'g', null))).toBe('no_rate');
    expect(paise(line(null, null, null, 1, 'g', true))).toBe('unpriced');
    expect(paise(line(5, 'g', 100, 1, 'g', true))).toBe('unpriced');
    // ₹10 lakh a gram for 2 kg: a slip, never an amount.
    expect(paise(line(2, 'kg', 100_000_000, 1, 'g'))).toBe('too_much');
    expect(paise(line(1, 'g', 100_000_000, 0.1, 'g'))).toBe(1_000_000_000);
  });
  it('copes with what an app from before costing kept: no rate field, units with no factor', () => {
    const old = line(5, 'g', 100);
    Reflect.deleteProperty(old, 'rate');
    expect(lineCost(old, units).kind).toBe('no_rate');
    const bare = new Map<string, CostUnit>([
      ['g', { dimension: 'mass', toBaseFactor: Number.NaN }],
    ]);
    expect(lineCost(line(5, 'g', 100, 1, 'g'), bare).kind).toBe('unit_mismatch');
  });
});

describe('sheetCost', () => {
  it('adds the rounded lines and counts what is missing, leaving out lines with no price', () => {
    const cost = sheetCost(
      [
        line(1, 'g', 100, 3, 'g'),
        line(2, 'g', 100, 3, 'g'),
        line(5, 'g', null),
        line(null, null, null, 1, 'g', true),
      ],
      units,
    );
    expect(cost).toMatchObject({ totalPaise: 100, costed: 2, unpriced: 1, missing: 1 });
  });
});

describe('money', () => {
  it('per portion uses the dish pax', () => {
    expect(perPortionPaise(146_780, 40)).toBe(3670);
    expect(perPortionPaise(100, 3)).toBe(33);
    expect(perPortionPaise(100, 0)).toBeNull();
  });
  it('shows and reads rupees', () => {
    expect(formatRupees(146_780)).toBe('₹1,467.80');
    expect(formatRupees(12_345_678)).toBe('₹1,23,456.78');
    expect(rupeesToPaise('95')).toBe(9500);
    expect(rupeesToPaise('95.5')).toBe(9550);
    expect(rupeesToPaise('₹1,250.75')).toBe(125_075);
    expect(rupeesToPaise('-3')).toBeNull();
    expect(rupeesToPaise('1.234')).toBeNull();
    expect(rupeesToPaise('')).toBeNull();
    // Up to ₹10 lakh a pack, as the server takes.
    expect(rupeesToPaise('1000000')).toBe(100_000_000);
    expect(rupeesToPaise('1000000.01')).toBeNull();
  });
  it('rounds a pack to its column', () => {
    expect(roundPack(1.23456)).toBe(1.235);
    expect(roundPack(200)).toBe(200);
  });
});
