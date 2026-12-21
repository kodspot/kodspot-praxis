import { describe, expect, it } from 'vitest';
import {
  countChange,
  fromMilli,
  median,
  milli,
  scale,
  showQuantity,
  suggestConversion,
  toBase,
  valueOut,
} from './stock.ts';

describe('the stores’ arithmetic', () => {
  it('reads and writes quantities as exact thousandths', () => {
    expect(milli('2.5')).toBe(2500n);
    expect(milli(0.001)).toBe(1n);
    expect(milli('-0.25')).toBe(-250n);
    expect(() => milli('1.2345')).toThrow('Not a quantity');
    expect(() => milli('2 kg')).toThrow('Not a quantity');
    expect(fromMilli(2500n)).toBe('2.500');
    expect(fromMilli(-250n)).toBe('-0.250');
  });

  it('turns a typed unit into the base unit', () => {
    // 2.5 kg is 2500 g; 3 tbsp is 45 ml; half a dozen is 6 pieces.
    expect(toBase(milli('2.5'), 1000)).toBe(milli('2500'));
    expect(toBase(milli(3), '15.000000')).toBe(milli(45));
    expect(toBase(milli('0.5'), 12)).toBe(milli(6));
  });

  it('values what goes out at the weighted average, to the paisa', () => {
    // Kishan's example: 1 kg of atta for ₹50, then 500 g used: ₹25 goes with it.
    const atta = { quantity: milli(1000), valuePaise: 5000n };
    expect(valueOut(atta, milli(500))).toBe(2500n);
    // Two deliveries at different prices: 1 kg at ₹50 and 2 kg at ₹56 is ₹162 for 3 kg.
    const both = { quantity: milli(3000), valuePaise: 16_200n };
    expect(valueOut(both, milli(1000))).toBe(5400n);
    // A third of a paisa is rounded, half away from zero.
    expect(valueOut({ quantity: milli(3), valuePaise: 100n }, milli(1))).toBe(33n);
    expect(valueOut({ quantity: milli(2), valuePaise: 1n }, milli(1))).toBe(1n);
    // Emptying the store takes its whole value: nothing is left over by rounding.
    expect(valueOut({ quantity: milli(3), valuePaise: 100n }, milli(3))).toBe(100n);
  });

  it('with nothing in stock, uses the newest delivery’s cost, and without one, nothing', () => {
    const empty = {
      quantity: -milli(200),
      valuePaise: -1000n,
      lastReceipt: { pricePaise: 5000n, quantity: milli(1000) },
    };
    expect(valueOut(empty, milli(100))).toBe(500n);
    expect(valueOut({ quantity: 0n, valuePaise: 0n }, milli(100))).toBe(0n);
    expect(valueOut({ quantity: milli(10), valuePaise: 10n }, 0n)).toBe(0n);
  });

  it('a count sets the stock, and moves its value at the average', () => {
    const level = { quantity: milli(1000), valuePaise: 5000n };
    // 900 g on the shelf: 100 g missing, ₹5 of value.
    expect(countChange(level, milli(900))).toEqual({ quantity: -milli(100), valuePaise: -500n });
    // 1.2 kg: 200 g found, at the average.
    expect(countChange(level, milli(1200))).toEqual({ quantity: milli(200), valuePaise: 1000n });
    // Matches the register: no change.
    expect(countChange(level, milli(1000))).toEqual({ quantity: 0n, valuePaise: 0n });
    // Empty: no value left at all.
    expect(countChange({ quantity: milli(3), valuePaise: 100n }, 0n)).toEqual({
      quantity: -milli(3),
      valuePaise: -100n,
    });
  });

  it('shows a quantity the way a store speaks', () => {
    expect(showQuantity(milli(2500), 'mass')).toBe('2.5 kg');
    expect(showQuantity(milli(250), 'mass')).toBe('250 g');
    expect(showQuantity(milli(1000), 'volume')).toBe('1 l');
    expect(showQuantity(milli('12.5'), 'mass')).toBe('12.5 g');
    expect(showQuantity(milli(30), 'count')).toBe('30 pcs');
    expect(showQuantity(-milli(200), 'mass')).toBe('−200 g');
    expect(showQuantity(milli('1234.5678'.slice(0, 8)), 'mass')).toBe('1.235 kg');
  });

  it('takes the middle value of a team’s sheets, so one typo cannot move the stock far', () => {
    expect(median([milli(500)])).toBe(milli(500));
    // 500 g, 500 g and a typo of 5 kg: 500 g.
    expect(median([milli(500), milli(5000), milli(500)])).toBe(milli(500));
    // Two sheets that differ: halfway.
    expect(median([milli(400), milli(500)])).toBe(milli(450));
    expect(median([1n, 2n])).toBe(2n);
    expect(() => median([])).toThrow('No values');
  });

  it('suggests usual weights by name, and only for the kinds asked', () => {
    expect(suggestConversion('Eggs', 'count', 'mass')).toBe(50);
    expect(suggestConversion('Red onion', 'count', 'mass')).toBe(100);
    expect(suggestConversion('Sunflower oil', 'volume', 'mass')).toBe(0.92);
    expect(suggestConversion('Sunflower oil', 'count', 'mass')).toBeNull();
    expect(suggestConversion('Saffron', 'count', 'mass')).toBeNull();
  });

  it('scales a recipe to a practical’s pax', () => {
    // 500 g for 4, cooked for 10: 1.25 kg.
    expect(scale(milli(500), 10, 4)).toBe(milli(1250));
    expect(scale(milli(1), 1, 3)).toBe(333n);
    expect(scale(1n, 1, 3)).toBe(0n);
    expect(scale(2n, 1, 3)).toBe(1n);
    expect(() => scale(milli(1), 1, 0)).toThrow('A recipe needs its pax');
  });
});
