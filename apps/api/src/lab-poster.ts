// A lab's attendance poster (ADR-0027) as an A4 PDF, through a Typst template
// (packages/render-templates/poster). Made on request (well under a second) and not kept: the code
// it carries is the lab's, so every copy downloaded is the same poster.
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { encode } from 'uqr';
import { createLimiter } from './share-card.ts';

const run = promisify(execFile);
const RENDER = fileURLToPath(new URL('../../../packages/render-templates/', import.meta.url));
const TIMEOUT_MS = 20_000;
// shortcut: one poster at a time in this process and 10 in line; posters are printed rarely.
const posters = createLimiter(1, 10);

export interface PosterInput {
  college: string;
  lab: string;
  /** What the QR code holds: the college's address for this lab's poster. */
  url: string;
  /** The college's colour, for the thin rule and the numbers; the code itself is always black. */
  accent: string;
  demo: boolean;
  printed: string;
}

/** The QR code as rows of "0" and "1", with the standard quiet border of 4 modules. */
export function qrMatrix(text: string): string[] {
  return encode(text, { ecc: 'M', border: 4 }).data.map((row) =>
    row.map((dark) => (dark ? '1' : '0')).join(''),
  );
}

export async function renderPoster(typst: string, input: PosterInput): Promise<Buffer> {
  const pdf = await posters(
    async () => {
      const work = await mkdtemp(join(tmpdir(), 'praxis-poster-'));
      try {
        await writeFile(
          join(work, 'poster.json'),
          JSON.stringify({
            college: input.college,
            lab: input.lab,
            accent: /^#[0-9a-fA-F]{6}$/.test(input.accent) ? input.accent : '#a84b1c',
            demo: input.demo,
            printed: input.printed,
            // The end of the code, so a printed poster can be told from a replaced one.
            code_tail: input.url.slice(-4),
            address: input.url.replace(/^https?:\/\//, ''),
            matrix: qrMatrix(input.url),
          }),
        );
        await copyFile(join(RENDER, 'poster', 'poster.typ'), join(work, 'poster.typ'));
        await run(
          typst,
          [
            'compile',
            '--root',
            work,
            '--font-path',
            join(RENDER, 'fonts'),
            '--ignore-system-fonts',
            join(work, 'poster.typ'),
            join(work, 'poster.pdf'),
          ],
          { timeout: TIMEOUT_MS, maxBuffer: 1_048_576 },
        );
        return await readFile(join(work, 'poster.pdf'));
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    },
    () => false,
  );
  if (!pdf) throw new Error('poster not made');
  return pdf;
}
