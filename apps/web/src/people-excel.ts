// People in Excel (Kishan, 9 Dec 2026): a template with the college's programmes and batches, the
// export (never with dates of birth), and the People sheet of a filled workbook as the CSV text
// the import reads.
import {
  bold,
  findSheet,
  sheetToCsv,
  wide,
  type Cell,
  type ReadSheet,
  type WriteSheet,
} from './excel.ts';
import { p } from './messages-people.ts';

export const PEOPLE_COLUMNS = [
  'Name',
  'Email',
  'URN',
  'Date of birth',
  'Programme',
  'Batch',
  'Role',
  'Status',
];

export interface ExportedPerson {
  name: string;
  email: string | null;
  urn: string | null;
  programme: string | null;
  batch: string | null;
  role: string;
  status: string;
}

export interface Programme {
  name: string;
  code: string;
  batches: { name: string }[];
}

/** The People sheet of a workbook, or its only sheet, as CSV text. */
export function peopleCsv(sheets: ReadSheet[]): string | undefined {
  const sheet =
    findSheet(sheets, p.importer.sheet) ?? (sheets.length === 1 ? sheets[0] : undefined);
  return sheet ? sheetToCsv(sheet.data) : undefined;
}

// Date of birth stays empty: it is never exported, and the import does not need it for someone
// already in the college.
const row = (x: ExportedPerson): Cell[] => [
  x.name,
  x.email ?? '',
  x.urn ?? '',
  '',
  x.programme ?? '',
  x.batch ?? '',
  x.role,
  x.status,
];

// Made-up people on example.com, shown only on the How to fill sheet.
const EXAMPLE: Cell[][] = [
  ['Asha Example', 'asha@example.com', 'URN-0001', '2008-05-14', 'BHM', '2026 A', 'student', ''],
  ['Ravi Example', 'ravi@example.com', '', '', '', '', 'professor', ''],
];

function howTo(programmes: Programme[]): Cell[][] {
  const h = p.importer.howTo;
  return [
    [bold(h.title)],
    ...h.intro.map((line) => [line]),
    [],
    ...h.columns.map(([column, note]) => [bold(column), note]),
    [],
    [bold(h.example)],
    PEOPLE_COLUMNS.map(bold),
    ...EXAMPLE,
    [],
    [bold(h.programmes)],
    ...programmes.map((x) => [x.code, `${x.name}: ${x.batches.map((b) => b.name).join(', ')}`]),
  ];
}

/** The workbook: the People sheet (empty for the template), then the instructions. */
export function peopleWorkbook(
  people: ExportedPerson[],
  programmes: Programme[],
): WriteSheet<Blob>[] {
  return [
    {
      sheet: p.importer.sheet,
      data: [PEOPLE_COLUMNS.map(bold), ...people.map(row)],
      stickyRowsCount: 1,
      columns: wide([28, 32, 14, 14, 12, 12, 12, 12]),
    },
    { sheet: p.importer.howTo.sheet, data: howTo(programmes), columns: wide([24, 100]) },
  ];
}
