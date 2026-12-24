// The stores' arithmetic (Phase 21c; Kishan, 21 Dec 2026), the same for the server and the screens.
// Quantities are thousandths of the ingredient's base unit (grams, millilitres, pieces) and money
// is paise, both as integers (BigInt): no float rounding anywhere. Stock is valued by weighted
// average: anything going out takes the average value of what is in stock.

/** "2.5" kg as thousandths of a kilogram: 2500n. At most 3 decimals, as the database keeps. */
export function milli(quantity: number | string): bigint {
  const text = typeof quantity === 'number' ? quantity.toFixed(3) : quantity.trim();
  const match = /^(-)?(\d+)(?:\.(\d{1,3}))?$/.exec(text);
  if (!match) throw new Error(`Not a quantity: ${text}`);
  const whole = BigInt(match[2] ?? '0') * 1000n + BigInt((match[3] ?? '').padEnd(3, '0'));
  return match[1] ? -whole : whole;
}

/** Thousandths back to the decimal text the database takes: 2500n is "2.500". */
export function fromMilli(value: bigint): string {
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  return `${sign}${abs / 1000n}.${String(abs % 1000n).padStart(3, '0')}`;
}

/** a / b rounded half away from zero, for integers of either sign. */
export function divRound(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new Error('Division by zero');
  const negative = a < 0n !== b < 0n;
  const x = a < 0n ? -a : a;
  const y = b < 0n ? -b : b;
  const q = (x * 2n + y) / (y * 2n);
  return negative ? -q : q;
}

/**
 * A quantity typed in a unit, in the base unit: 2.5 kg (factor 1000) is 2500 g. The factor has at
 * most 6 decimals (units.to_base_factor); the result is rounded to a thousandth.
 */
export function toBase(quantityMilli: bigint, factor: number | string): bigint {
  const micro = BigInt(Math.round(Number(factor) * 1_000_000));
  return divRound(quantityMilli * micro, 1_000_000n);
}

/** What a store holds of one ingredient: the sums of its register. */
export interface StockLevel {
  /** Thousandths of the base unit; below zero when more went out than was recorded coming in. */
  quantity: bigint;
  valuePaise: bigint;
  /** The newest delivery's cost per thousandth, as paise over thousandths, for an empty store. */
  lastReceipt?: { pricePaise: bigint; quantity: bigint } | undefined;
}

/**
 * The value that goes out with `out` thousandths (a positive number), at the weighted average.
 * With stock on hand, the average of what is there; with none, the newest delivery's cost; never
 * delivered, nothing. Emptying the store exactly takes its whole value, so no paisa is left over.
 */
export function valueOut(level: StockLevel, out: bigint): bigint {
  if (out <= 0n) return 0n;
  if (level.quantity > 0n) {
    if (out === level.quantity) return level.valuePaise;
    return divRound(level.valuePaise * out, level.quantity);
  }
  if (level.lastReceipt && level.lastReceipt.quantity > 0n)
    return divRound(level.lastReceipt.pricePaise * out, level.lastReceipt.quantity);
  return 0n;
}

/**
 * The change a count makes: the stock becomes `counted`, and its value moves at the average. A
 * count of nothing leaves no value; stock found that was not on record comes in at the average.
 */
export function countChange(
  level: StockLevel,
  counted: bigint,
): { quantity: bigint; valuePaise: bigint } {
  const quantity = counted - level.quantity;
  if (counted === 0n) return { quantity, valuePaise: -level.valuePaise };
  if (quantity < 0n) return { quantity, valuePaise: -valueOut(level, -quantity) };
  return { quantity, valuePaise: valueOut(level, quantity) };
}

/** Thousandths as a short decimal: 2500n is "2.5". */
const decimal = (m: bigint) => {
  const whole = m / 1000n;
  const part = String(m % 1000n)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return part ? `${whole}.${part}` : String(whole);
};

/** The friendly way to show a quantity in base units: 2500 g is "2.5 kg", 250 ml is "250 ml". */
export function showQuantity(quantityMilli: bigint, dimension: string): string {
  const big = { mass: ['g', 'kg'], volume: ['ml', 'l'] }[dimension];
  const abs = quantityMilli < 0n ? -quantityMilli : quantityMilli;
  const sign = quantityMilli < 0n ? '−' : '';
  if (big && abs >= 1_000_000n) return `${sign}${decimal(divRound(abs, 1000n))} ${big[1]}`;
  const one = abs === 1000n;
  const word =
    {
      bunch: one ? 'bunch' : 'bunches',
      sprig: one ? 'sprig' : 'sprigs',
      pinch: one ? 'pinch' : 'pinches',
    }[dimension] ?? 'pcs';
  return `${sign}${decimal(abs)} ${big ? big[0] : word}`;
}

/**
 * The middle value of a team's sheets for one ingredient (Phase 21d): one sheet's typo cannot
 * move the stock far. With an even number, the halfway point of the two middle ones.
 */
export function median(values: readonly bigint[]): bigint {
  if (values.length === 0) throw new Error('No values');
  const sorted = values.toSorted((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0n;
  if (sorted.length % 2 === 1) return upper;
  return divRound((sorted[mid - 1] ?? 0n) + upper, 2n);
}

/** Usual weights, offered when a store sets how an ingredient used by the piece or spoon is kept. */
export const CONVERSION_SUGGESTIONS: readonly {
  words: readonly string[];
  from: 'count' | 'volume';
  to: 'mass' | 'volume';
  factor: number;
}[] = [
  { words: ['egg'], from: 'count', to: 'mass', factor: 50 },
  { words: ['onion'], from: 'count', to: 'mass', factor: 100 },
  { words: ['tomato'], from: 'count', to: 'mass', factor: 100 },
  { words: ['potato'], from: 'count', to: 'mass', factor: 150 },
  { words: ['lemon', 'lime'], from: 'count', to: 'mass', factor: 50 },
  { words: ['garlic'], from: 'count', to: 'mass', factor: 5 },
  { words: ['chilli', 'chili'], from: 'count', to: 'mass', factor: 5 },
  { words: ['carrot'], from: 'count', to: 'mass', factor: 80 },
  { words: ['oil'], from: 'volume', to: 'mass', factor: 0.92 },
  { words: ['ghee'], from: 'volume', to: 'mass', factor: 0.91 },
  { words: ['milk'], from: 'volume', to: 'mass', factor: 1.03 },
  { words: ['honey'], from: 'volume', to: 'mass', factor: 1.42 },
  { words: ['sugar'], from: 'volume', to: 'mass', factor: 0.85 },
  { words: ['salt'], from: 'volume', to: 'mass', factor: 1.2 },
  { words: ['flour', 'maida', 'atta'], from: 'volume', to: 'mass', factor: 0.53 },
];

/** A usual weight for an ingredient's name, if one is known: a suggestion, never applied alone. */
export function suggestConversion(name: string, from: string, to: string): number | null {
  const lower = name.toLowerCase();
  return (
    CONVERSION_SUGGESTIONS.find(
      (x) => x.from === from && x.to === to && x.words.some((w) => lower.includes(w)),
    )?.factor ?? null
  );
}

/** A recipe's quantity for a practical's pax: base quantity × pax ÷ the recipe's own pax. */
export function scale(quantityMilli: bigint, pax: number, basePax: number): bigint {
  if (basePax <= 0) throw new Error('A recipe needs its pax');
  return divRound(quantityMilli * BigInt(pax), BigInt(basePax));
}
