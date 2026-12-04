// Scaling a dish's quantities to the number of people (J4.2). Shared by the API, which stores the
// result, and the screen, which shows it.

/** Quantities are stored with three decimals (numeric(12,3)); nothing scales below 0.001. */
export const QUANTITY_STEP = 0.001;
export const QUANTITY_MAX = 999_999;

/**
 * The quantity for `pax` people, from the dish's quantity for `basePax`. Rounded to three decimals
 * (half away from zero), never below 0.001 and never above the column's limit.
 */
export function scaleQuantity(base: number, basePax: number, pax: number): number {
  const scaled = Math.round(((base * pax) / basePax) * 1000) / 1000;
  return Math.min(QUANTITY_MAX, Math.max(QUANTITY_STEP, scaled));
}

/** A stored quantity as people read it: no trailing zeros, at most three decimals. */
export function formatQuantity(quantity: number): string {
  return String(Math.round(quantity * 1000) / 1000);
}
