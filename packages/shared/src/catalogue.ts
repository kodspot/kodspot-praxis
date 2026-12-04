// Catalogue rules shared by the API, the import and the web app (SPEC J2, DATA_MODEL catalogue).

/** Every college starts with these units. Factors convert to the dimension's base: g, ml, piece. */
export const DEFAULT_UNITS = [
  { code: 'g', name: 'gram', dimension: 'mass', toBase: 1 },
  { code: 'kg', name: 'kilogram', dimension: 'mass', toBase: 1000 },
  { code: 'ml', name: 'millilitre', dimension: 'volume', toBase: 1 },
  { code: 'l', name: 'litre', dimension: 'volume', toBase: 1000 },
  { code: 'tsp', name: 'teaspoon', dimension: 'volume', toBase: 5 },
  { code: 'tbsp', name: 'tablespoon', dimension: 'volume', toBase: 15 },
  { code: 'cup', name: 'cup', dimension: 'volume', toBase: 240 },
  { code: 'pc', name: 'piece', dimension: 'count', toBase: 1 },
  { code: 'dozen', name: 'dozen', dimension: 'count', toBase: 12 },
  { code: 'bunch', name: 'bunch', dimension: 'count', toBase: 1 },
  { code: 'sprig', name: 'sprig', dimension: 'count', toBase: 1 },
  { code: 'pinch', name: 'pinch', dimension: 'count', toBase: 1 },
] as const;

/**
 * The form names are compared in: Unicode-normalised, trimmed, lower case, single spaces. So
 * "Jeera", " jeera " and "JEERA" are the same ingredient name.
 */
export function normalizeName(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase().replaceAll(/\s+/g, ' ');
}
