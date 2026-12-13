// What an ingredient line costs (Phase 15b; Kishan, 13 Dec 2026). One function for the phone, the
// server, the professor's review and the PDF, in exact integer arithmetic, so all four show the
// same rupees. No percentage or selling-price formula: the college gives that later, under a new
// COSTING_VERSION, and sheets keep the version they were costed with.

/** Raised when the way a sheet is costed changes; each sheet stores the version it used. */
export const COSTING_VERSION = 1;

/** The most a pack may cost (₹10 lakh), and one line (₹1 crore): more is a slip. */
export const MAX_PRICE_PAISE = 100_000_000;
export const MAX_LINE_PAISE = 1_000_000_000;

/** A pack quantity as its column keeps it: to 3 decimals, so the phone costs what is stored. */
export const roundPack = (quantity: number) => Math.round(quantity * 1000) / 1000;

/** Where a rate came from. The college's own, or what the student found and typed in. */
export const RATE_SOURCES = ['college', 'blinkit', 'market', 'shop', 'other'] as const;
export type RateSource = (typeof RATE_SOURCES)[number];

/** A price for a pack: ₹95 for 200 g is { pricePaise: 9500, quantity: 200, unitId: <g> }. */
export interface Rate {
  pricePaise: number;
  quantity: number;
  unitId: string;
}

export interface CostUnit {
  dimension: string;
  /** To the dimension's base unit (g, ml or piece). */
  toBaseFactor: number;
}

export type LineCost =
  | { kind: 'costed'; paise: number }
  /** To taste, or needs no price of its own: neither costed nor missing. */
  | { kind: 'unpriced' }
  | { kind: 'no_quantity' }
  | { kind: 'no_rate' }
  /** The rate is per kg and the line is in pieces, or the like. */
  | { kind: 'unit_mismatch' }
  /** More than ₹1 crore on one line: a slip in the quantity or the rate, never costed. */
  | { kind: 'too_much' };

export interface CostLine {
  quantity: number | null;
  unitId: string | null;
  rate: Rate | null;
  unpriced: boolean;
}

// Quantities have at most 3 decimals and unit factors at most 6 (their columns' scales).
const milli = (n: number) => BigInt(Math.round(n * 1_000));
const micro = (n: number) => BigInt(Math.round(n * 1_000_000));

/** Rounded half up to a whole paisa: the amount a line shows, and the one totals add. */
function roundDiv(numerator: bigint, denominator: bigint): number {
  return Number((2n * numerator + denominator) / (2n * denominator));
}

/** A unit costing can convert with; units kept by an app from before costing have no factor. */
function usable(unit: CostUnit | undefined): unit is CostUnit {
  return unit !== undefined && Number.isFinite(unit.toBaseFactor) && unit.toBaseFactor > 0;
}

export function lineCost(line: CostLine, units: ReadonlyMap<string, CostUnit>): LineCost {
  if (line.unpriced) return { kind: 'unpriced' };
  if (line.quantity === null || line.unitId === null) return { kind: 'no_quantity' };
  // undefined too: a line kept on a phone by an app from before costing has no rate field.
  if (line.rate === null || line.rate === undefined) return { kind: 'no_rate' };
  const used = units.get(line.unitId);
  const per = units.get(line.rate.unitId);
  if (!usable(used) || !usable(per) || used.dimension !== per.dimension)
    return { kind: 'unit_mismatch' };
  const numerator =
    milli(line.quantity) * micro(used.toBaseFactor) * BigInt(Math.round(line.rate.pricePaise));
  const denominator = milli(line.rate.quantity) * micro(per.toBaseFactor);
  if (denominator <= 0n) return { kind: 'no_rate' };
  const paise = roundDiv(numerator, denominator);
  return paise > MAX_LINE_PAISE ? { kind: 'too_much' } : { kind: 'costed', paise };
}

export interface SheetCost {
  /** The sum of the costed lines' rounded amounts. */
  totalPaise: number;
  costed: number;
  unpriced: number;
  /** Lines that should have a price and cannot be costed yet. */
  missing: number;
  lines: LineCost[];
}

export function sheetCost(lines: CostLine[], units: ReadonlyMap<string, CostUnit>): SheetCost {
  const costs = lines.map((l) => lineCost(l, units));
  let totalPaise = 0;
  let costed = 0;
  let unpriced = 0;
  for (const c of costs) {
    if (c.kind === 'costed') {
      totalPaise += c.paise;
      costed += 1;
    } else if (c.kind === 'unpriced') unpriced += 1;
  }
  return { totalPaise, costed, unpriced, missing: costs.length - costed - unpriced, lines: costs };
}

/** The cost of one portion: the total over the dish's pax, rounded half up to a paisa. */
export function perPortionPaise(totalPaise: number, pax: number): number | null {
  if (!Number.isInteger(pax) || pax < 1) return null;
  return roundDiv(BigInt(totalPaise), BigInt(pax));
}

const RUPEES = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** ₹1,467.80 */
export function formatRupees(paise: number): string {
  return RUPEES.format(paise / 100);
}

/** Typed rupees ("95", "95.5", "1,250.75") to paise, up to ₹10 lakh; null when it is not one. */
export function rupeesToPaise(text: string): number | null {
  const clean = text.replace(/[₹,\s]/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole = '0', fraction = ''] = clean.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return paise <= MAX_PRICE_PAISE ? paise : null;
}
