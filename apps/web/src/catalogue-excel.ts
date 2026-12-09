// The catalogue in Excel (Kishan, 9 Dec 2026): a template anyone, or an AI tool, can fill; the
// export, to edit next year and import back; and reading a filled workbook as the CSV text the
// import reads. The two libraries load only when used.
import type { Sheet as ReadSheet } from 'read-excel-file/browser';
import type { Cell, Sheet as WriteSheet } from 'write-excel-file/browser';
import { c } from './messages-catalogue.ts';

export const INGREDIENT_COLUMNS = ['Name', 'Aliases', 'Unit', 'Category'];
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
];
/** The most each sheet may send, and the whole request in bytes: the server's limits. */
export const LIMITS = { ingredients: 400_000, dishes: 500_000, bytes: 1_000_000 };

export interface CatalogueExport {
  ingredients: { name: string; aliases: string[]; unit: string; category: string | null }[];
  dishes: {
    code: string;
    name: string;
    basePax: number;
    cookingTimeMin: number | null;
    temperatureC: number | null;
    portionSize: number | null;
    portionUnit: string | null;
    lines: { ingredient: string; quantity: number; unit: string; miseEnPlace: string | null }[];
  }[];
}

type ReadCell = ReadSheet['data'][number][number];

const cellText = (value: ReadCell) =>
  value === null ? '' : value instanceof Date ? value.toISOString().slice(0, 10) : String(value);

// A line break inside a cell becomes a space, so each CSV line is one spreadsheet row and the
// import's row numbers are the ones Excel shows.
const quote = (text: string) => {
  const one = text.replaceAll(/\r\n|\r|\n/g, ' ');
  return /[",]/.test(one) ? `"${one.replaceAll('"', '""')}"` : one;
};

/** One sheet as CSV text, a line per row. */
export function sheetToCsv(rows: ReadSheet['data']): string {
  return rows.map((row) => row.map((cell) => quote(cellText(cell))).join(',')).join('\n');
}

/** The Ingredients and Dishes sheets of a workbook, found by name in any case. */
export function catalogueFiles(sheets: ReadSheet[]): { ingredients?: string; dishes?: string } {
  const find = (name: string) =>
    sheets.find((s) => s.sheet.trim().toLowerCase() === name.toLowerCase());
  const ingredients = find(c.excel.ingredientsSheet);
  const dishes = find(c.excel.dishesSheet);
  return {
    ...(ingredients ? { ingredients: sheetToCsv(ingredients.data) } : {}),
    ...(dishes ? { dishes: sheetToCsv(dishes.data) } : {}),
  };
}

export async function readWorkbook(file: File): Promise<ReadSheet[]> {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  return readXlsxFile(file);
}

const bold = (value: string): Cell => ({ value, fontWeight: 'bold' });
const blank = (value: string | number | null) => value ?? '';

function ingredientRows(data: CatalogueExport): Cell[][] {
  return [
    INGREDIENT_COLUMNS.map(bold),
    ...data.ingredients.map((i) => [i.name, i.aliases.join('; '), i.unit, blank(i.category)]),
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

const wide = (widths: number[]) => widths.map((width) => ({ width }));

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
      columns: wide([28, 32, 10, 16]),
    },
    {
      sheet: c.excel.dishesSheet,
      data: dishRows(data),
      stickyRowsCount: 1,
      columns: wide([12, 28, 10, 16, 14, 12, 12, 28, 10, 8, 28]),
    },
    { sheet: c.excel.howTo.sheet, data: howToRows(units), columns: wide([30, 90]) },
  ];
}

export async function download(sheets: WriteSheet<Blob>[], fileName: string): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  await writeXlsxFile(sheets).toFile(fileName);
}
