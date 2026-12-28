export interface CsvRecord {
  /** The spreadsheet row the record starts on, counting from 1: what a person sees. */
  line: number;
  cells: string[];
}

/** A cell in quotes may run over this many rows; more is a stray quote swallowing rows. */
const MAX_CELL_ROWS = 10;

/** A file that cannot be read as rows: refused (400) with what to fix, never part read. */
class CsvError extends Error {
  readonly statusCode = 400;
}

/**
 * Parses CSV text as spreadsheets save it (RFC 4180): quoted fields, doubled quotes inside them,
 * line breaks inside quotes, CRLF or LF line ends, an optional byte-order mark. Blank lines are
 * dropped, but every record keeps the row it starts on, so reports name the right row. A quote
 * that never closes, or a cell in quotes over more than ten rows, is refused, naming the row it
 * starts on: a stray quote would otherwise take every row after it into one cell (audit A97).
 */
export function parseCsv(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let field = '';
  let quoted = false;
  let opened = 1;
  let line = 1;
  let start = 1;
  const input = text.startsWith('﻿') ? text.slice(1) : text;
  const stray = (what: string) =>
    new CsvError(
      `Row ${opened}: a cell starts with a quote mark (") that ${what}, so the rows after it would be read as part of that cell. Remove the stray quote mark, or close it.`,
    );
  const end = () => {
    cells.push(field);
    if (cells.some((c) => c.trim() !== '')) records.push({ line: start, cells });
    cells = [];
    field = '';
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '\n' && ++line - opened >= MAX_CELL_ROWS)
        throw stray(`runs on over more than ${MAX_CELL_ROWS} rows`);
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && field === '') {
      quoted = true;
      opened = line;
    } else if (c === ',') {
      cells.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      end();
      line++;
      start = line;
    } else field += c;
  }
  if (quoted) throw stray('never closes');
  if (field !== '' || cells.length > 0) end();
  return records;
}
