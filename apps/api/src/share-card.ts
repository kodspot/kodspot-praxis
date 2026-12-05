// One share card (J9.1): the record's photo and a few words through a Typst template
// (packages/render-templates/share), as a JPEG at the platform's size. Made on request, while the
// student waits (about 0.3 s), and not kept: the student's phone holds it until they share it.
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { ShareSize, ShareTemplate } from '@praxis/shared';
import sharp from 'sharp';

const run = promisify(execFile);
const RENDER = fileURLToPath(new URL('../../../packages/render-templates/', import.meta.url));
const TEMPLATES = join(RENDER, 'share');
const FONTS = join(RENDER, 'fonts');
const TIMEOUT_MS = 20_000;
/** The photo as Typst gets it: plenty for a 1080 px card, small enough to be quick. */
const PHOTO_PX = 1600;

export interface CardInput {
  template: ShareTemplate;
  size: ShareSize;
  dish: string;
  kind: string;
  date: string;
  /** Only on reviewed work (J9.4). */
  college: string | null;
  /** Only when the student chooses. */
  student: string | null;
  photo: Buffer;
}

// shortcut: at most two cards at once in this process (Typst takes a core and ~60 MB each); a
// shared limit when there is a second API instance.
const AT_ONCE = 2;
let running = 0;
const queue: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => queue.push(go));
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    queue.shift()?.();
  }
}

export function renderCard(typst: string, input: CardInput): Promise<Buffer> {
  return slot(async () => {
    const work = await mkdtemp(join(tmpdir(), 'praxis-card-'));
    try {
      const photo = await sharp(input.photo)
        .rotate()
        .resize({ width: PHOTO_PX, height: PHOTO_PX, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer();
      await writeFile(join(work, 'photo.jpg'), photo);
      // Values reach Typst as data, never as markup (lib.typ shows them as plain text).
      await writeFile(
        join(work, 'share.json'),
        JSON.stringify({
          size: input.size,
          dish: input.dish,
          kind: input.kind,
          date: input.date,
          college: input.college,
          student: input.student,
          photo: 'photo.jpg',
        }),
      );
      await copyFile(join(TEMPLATES, 'lib.typ'), join(work, 'lib.typ'));
      await copyFile(join(TEMPLATES, `${input.template}.typ`), join(work, 'card.typ'));
      await run(
        typst,
        [
          'compile',
          '--root',
          work,
          '--font-path',
          FONTS,
          '--ignore-system-fonts',
          '--format',
          'png',
          '--ppi',
          '144',
          join(work, 'card.typ'),
          join(work, 'card.png'),
        ],
        { timeout: TIMEOUT_MS, maxBuffer: 1_048_576 },
      );
      return await sharp(await readFile(join(work, 'card.png')))
        .jpeg({ quality: 88, mozjpeg: true })
        .toBuffer();
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
}
