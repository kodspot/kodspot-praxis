export interface CsvRecord {
  /** The spreadsheet row the record starts on, counting from 1: what a person sees. */
  line: number;
  cells: string[];
}

/**
 * Parses CSV text as spreadsheets save it (RFC 4180): quoted fields, doubled quotes inside them,
 * line breaks inside quotes, CRLF or LF line ends, an optional byte-order mark. Blank lines are
 * dropped, but every record keeps the row it starts on, so reports name the right row.
 */
export function parseCsv(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const input = text.startsWith('﻿') ? text.slice(1) : text;
  const end = () => {
    cells.push(field);
    if (cells.some((c) => c.trim() !== '')) records.push({ line: start, cells });
    cells = [];
    field = '';
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '\n') line++;
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      cells.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      end();
      line++;
      start = line;
    } else field += c;
  }
  if (field !== '' || cells.length > 0) end();
  return records;
}
