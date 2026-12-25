// Catalogue rules shared by the API, the import and the web app (SPEC J2, DATA_MODEL catalogue).

/**
 * Every college starts with these units. Factors convert to the dimension's base: g, ml, piece. A
 * bunch, a sprig and a pinch are each a kind of their own (audit A4): none is a number of pieces.
 */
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
  { code: 'bunch', name: 'bunch', dimension: 'bunch', toBase: 1 },
  { code: 'sprig', name: 'sprig', dimension: 'sprig', toBase: 1 },
  { code: 'pinch', name: 'pinch', dimension: 'pinch', toBase: 1 },
] as const;

/**
 * Every college starts with these courses, in the order an Indian menu is served (Kishan, 13 Dec
 * 2026). Beverages has three below it; the alcoholic one is shown, as the syllabus has it, and not
 * offered until a college says so. A college may rename, reorder or add; the sync never undoes it.
 */
export const DEFAULT_COURSES = [
  { key: 'appetiser', name: 'Appetiser' },
  { key: 'soup', name: 'Soup' },
  { key: 'salad', name: 'Salad' },
  { key: 'pickle', name: 'Pickle' },
  { key: 'papad', name: 'Papad' },
  { key: 'raitha', name: 'Raitha' },
  { key: 'starter', name: 'Starter' },
  { key: 'indian_breads', name: 'Indian breads' },
  { key: 'main_veg', name: 'Main course · Veg' },
  { key: 'main_nonveg', name: 'Main course · Non-veg' },
  { key: 'rice', name: 'Rice and biryani' },
  { key: 'dal', name: 'Dal' },
  { key: 'curds', name: 'Curds' },
  { key: 'dessert', name: 'Dessert' },
  { key: 'beverages', name: 'Beverages' },
  { key: 'beverages_hot', name: 'Hot', parent: 'beverages' },
  { key: 'beverages_cold', name: 'Cold, non-alcoholic', parent: 'beverages' },
  { key: 'beverages_alcoholic', name: 'Cold, alcoholic', parent: 'beverages', offered: false },
  // Activities that are not cooking: table setup, napkins, service (ADR-0028, Phase 16b).
  { key: 'service', name: 'Service and presentation' },
] as const satisfies readonly { key: string; name: string; parent?: string; offered?: boolean }[];

/**
 * The form names are compared in: Unicode-normalised, trimmed, lower case, single spaces. So
 * "Jeera", " jeera " and "JEERA" are the same ingredient name.
 */
export function normalizeName(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase().replaceAll(/\s+/g, ' ');
}
