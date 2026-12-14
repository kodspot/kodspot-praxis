// The catalogue in Excel (Kishan, 9 Dec 2026): a template anyone, or an AI tool, can fill; the
// export, to edit next year and import back; and the Ingredients and Dishes sheets of a filled
// workbook, as the CSV text the import reads.
import {
  bold,
  findSheet,
  sheetToCsv,
  wide,
  type Cell,
  type ReadSheet,
  type WriteSheet,
} from './excel.ts';
import { c } from './messages-catalogue.ts';

export const INGREDIENT_COLUMNS = ['Name', 'Aliases', 'Unit', 'Category', 'Kind'];
export const DISH_COLUMNS = [
  'Dish code',
  'Dish name',
  'Base pax',
  'Cooking time min',
  'Temperature C',
  'Portion size',
  'Portion unit',
  'Ingredient',
  'Quantity',
  'Unit',
  'Mise en place',
  'Kind',
];
/** The most each sheet may send, and the whole request in bytes: the server's limits. */
export const LIMITS = { ingredients: 400_000, dishes: 500_000, bytes: 1_000_000 };

export interface CatalogueExport {
  ingredients: {
    name: string;
    aliases: string[];
    unit: string;
    category: string | null;
    /** Absent from an export made before it existed. */
    kind?: string;
  }[];
  dishes: {
    code: string;
    name: string;
    basePax: number;
    cookingTimeMin: number | null;
    temperatureC: number | null;
    portionSize: number | null;
    portionUnit: string | null;
    kind?: string;
    lines: { ingredient: string; quantity: number; unit: string; miseEnPlace: string | null }[];
  }[];
}

/** The Ingredients and Dishes sheets of a workbook, found by name in any case. */
export function catalogueFiles(sheets: ReadSheet[]): { ingredients?: string; dishes?: string } {
  const ingredients = findSheet(sheets, c.excel.ingredientsSheet);
  const dishes = findSheet(sheets, c.excel.dishesSheet);
  return {
    ...(ingredients ? { ingredients: sheetToCsv(ingredients.data) } : {}),
    ...(dishes ? { dishes: sheetToCsv(dishes.data) } : {}),
  };
}

const blank = (value: string | number | null) => value ?? '';

function ingredientRows(data: CatalogueExport): Cell[][] {
  return [
    INGREDIENT_COLUMNS.map(bold),
    ...data.ingredients.map((i) => [
      i.name,
      i.aliases.join('; '),
      i.unit,
      blank(i.category),
      i.kind ?? 'ingredient',
    ]),
  ];
}

/** One row per ingredient line; the dish's own details are on its first row only. */
function dishRows(data: CatalogueExport): Cell[][] {
  return [
    DISH_COLUMNS.map(bold),
    ...data.dishes.flatMap((d) => {
      const own = [
        d.name,
        d.basePax,
        blank(d.cookingTimeMin),
        blank(d.temperatureC),
        blank(d.portionSize),
        blank(d.portionUnit),
      ];
      const lines = d.lines.length > 0 ? d.lines : [null];
      return lines.map((l, n) => [
        d.code,
        ...(n === 0 ? own : own.map(() => '')),
        l?.ingredient ?? '',
        l?.quantity ?? '',
        l?.unit ?? '',
        blank(l?.miseEnPlace ?? null),
        n === 0 ? (d.kind ?? 'dish') : '',
      ]);
    }),
  ];
}

// A small catalogue that imports cleanly: shown on the "How to fill" sheet, never in the sheets
// that are imported, so a template sent back unfilled adds nothing.
export const EXAMPLE: CatalogueExport = {
  ingredients: [
    { name: 'Basmati rice', aliases: ['chawal'], unit: 'g', category: 'grain' },
    { name: 'Ghee', aliases: ['clarified butter'], unit: 'g', category: 'dairy' },
    { name: 'Cumin seeds', aliases: ['jeera', 'zeera'], unit: 'g', category: 'spice' },
    { name: 'Salt', aliases: ['namak'], unit: 'g', category: 'spice' },
  ],
  dishes: [
    {
      code: 'IND-01',
      name: 'Jeera rice',
      basePax: 4,
      cookingTimeMin: 25,
      temperatureC: null,
      portionSize: 150,
      portionUnit: 'g',
      lines: [
        { ingredient: 'Basmati rice', quantity: 300, unit: 'g', miseEnPlace: 'washed, soaked' },
        { ingredient: 'Ghee', quantity: 20, unit: 'g', miseEnPlace: null },
        { ingredient: 'jeera', quantity: 5, unit: 'g', miseEnPlace: null },
        { ingredient: 'Salt', quantity: 5, unit: 'g', miseEnPlace: null },
      ],
    },
  ],
};

function howToRows(units: { code: string; name: string }[]): Cell[][] {
  const h = c.excel.howTo;
  return [
    [bold(h.title)],
    ...h.intro.map((line) => [line]),
    [],
    [bold(c.excel.ingredientsSheet)],
    ...h.ingredients.map(([column, note]) => [bold(column), note]),
    [],
    [bold(c.excel.dishesSheet)],
    ...h.dishes.map(([column, note]) => [bold(column), note]),
    [],
    [bold(h.again)],
    ...h.againNotes.map((line) => [line]),
    [],
    [bold(h.example(c.excel.ingredientsSheet))],
    ...ingredientRows(EXAMPLE),
    [],
    [bold(h.example(c.excel.dishesSheet))],
    ...dishRows(EXAMPLE),
    [],
    [bold(h.units)],
    ...units.map((u) => [u.code, u.name]),
  ];
}

/** The workbook: the two sheets that are imported, then the instructions. */
export function workbook(
  data: CatalogueExport,
  units: { code: string; name: string }[],
): WriteSheet<Blob>[] {
  return [
    {
      sheet: c.excel.ingredientsSheet,
      data: ingredientRows(data),
      stickyRowsCount: 1,
      columns: wide([28, 32, 10, 16, 12]),
    },
    {
      sheet: c.excel.dishesSheet,
      data: dishRows(data),
      stickyRowsCount: 1,
      columns: wide([12, 28, 10, 16, 14, 12, 12, 28, 10, 8, 28, 10]),
    },
    { sheet: c.excel.howTo.sheet, data: howToRows(units), columns: wide([30, 90]) },
  ];
}
