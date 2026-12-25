// The Functions module's papers as A4 PDFs (Phase 23c and 23e), through one Typst template
// (packages/render-templates/function): prospectuses, one function a page, and registers and
// reports as a table. Made on request and not kept: a prospectus is printed from a frozen version,
// so every copy of a version is the same paper.
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createLimiter } from './share-card.ts';

const run = promisify(execFile);
const RENDER = fileURLToPath(new URL('../../../packages/render-templates/', import.meta.url));
const TIMEOUT_MS = 30_000;
// shortcut: one paper at a time in this process and 10 in line; a month's prospectuses are one paper.
const papers = createLimiter(1, 10);

export interface College {
  name: string;
  /** The lines under the name on the college's papers. */
  header: string | null;
  /** The college's logo as a JPEG, if it has one. */
  logo: Buffer | null;
}

/** One function as the paper shows it: every value already in words. */
export interface ProspectusPage {
  number: string;
  /** "Version 2, issued 22 May 2031, 16:10 by …", or what this print is instead. */
  version: string;
  /** Printed across the page when it must not be taken for a standing permission. */
  stamp: string | null;
  partyName: string;
  billTo: string;
  paymentMode: string;
  nature: string;
  heldOn: string;
  timings: string;
  bookedOn: string;
  venue: string;
  seating: string;
  pax: string;
  menu: string[];
  /** The same lines under their courses; absent on a menu with no course. */
  menuCourses?: { course: string; lines: string[] }[] | undefined;
  price: string;
  service: string;
  vips: string;
  bookedBy: string;
  mobile: string;
  idCopy: string;
  special: string;
  flowers: string;
  entranceExit: string;
  others: string;
  visitorBook: string;
  note: string;
  inCharge: string;
  permitted: string;
  /** The lines at its foot: the version's own, or the college's today on the working plan. */
  notes: string[];
}

export type Paper =
  | { kind: 'prospectus'; footer: string; items: ProspectusPage[] }
  | {
      kind: 'report';
      footer: string;
      title: string;
      subtitle: string;
      columns: string[];
      /** Each column's share of the width. */
      widths: number[];
      rows: string[][];
      empty: string;
    };

export async function renderPaper(typst: string, college: College, paper: Paper): Promise<Buffer> {
  const pdf = await papers(
    async () => {
      const work = await mkdtemp(join(tmpdir(), 'praxis-function-'));
      try {
        if (college.logo) await writeFile(join(work, 'logo.jpg'), college.logo);
        await writeFile(
          join(work, 'data.json'),
          JSON.stringify({
            ...paper,
            college: {
              name: college.name,
              header: college.header,
              logo: college.logo ? 'logo.jpg' : null,
            },
          }),
        );
        await copyFile(join(RENDER, 'function', 'documents.typ'), join(work, 'documents.typ'));
        await run(
          typst,
          [
            'compile',
            '--root',
            work,
            '--font-path',
            join(RENDER, 'fonts'),
            '--ignore-system-fonts',
            join(work, 'documents.typ'),
            join(work, 'documents.pdf'),
          ],
          { timeout: TIMEOUT_MS, maxBuffer: 1_048_576 },
        );
        return await readFile(join(work, 'documents.pdf'));
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    },
    () => false,
  );
  if (!pdf) throw new Error('paper not made');
  return pdf;
}
