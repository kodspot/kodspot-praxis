// Excel in the browser, for any list (Kishan, 9 Dec 2026): a workbook is read here and sent to the
// server as CSV text, so the server parses no Excel file; and a workbook is written here for a
// download. The two libraries load only when used.
import type { Sheet as ReadSheet } from 'read-excel-file/browser';
import type { Cell, Sheet as WriteSheet } from 'write-excel-file/browser';

export type { ReadSheet, WriteSheet, Cell };

/** Files larger than this are refused before they are read. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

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

/** A sheet found by its name, in any case and spacing. */
export const findSheet = (sheets: ReadSheet[], name: string) =>
  sheets.find((s) => s.sheet.trim().toLowerCase() === name.toLowerCase());

export async function readWorkbook(file: File): Promise<ReadSheet[]> {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  return readXlsxFile(file);
}

export const bold = (value: string): Cell => ({ value, fontWeight: 'bold' });
export const wide = (widths: number[]) => widths.map((width) => ({ width }));

export async function download(sheets: WriteSheet<Blob>[], fileName: string): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  await writeXlsxFile(sheets).toFile(fileName);
}

/** Today in the person's own time zone, for a file name: 2026-12-09. */
export const today = () => new Date().toLocaleDateString('en-CA');
