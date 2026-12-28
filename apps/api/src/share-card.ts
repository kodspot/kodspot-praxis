// One share card (J9.1): the record's photo and a few words through a Typst template
// (packages/render-templates/share), as a JPEG at the platform's size. Made on request, while the
// student waits (about 0.3 s), and not kept: the student's phone holds it until they share it.
import { execFile } from 'node:child_process';
import type { ServerResponse } from 'node:http';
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
}

/** The line for cards is full: the student is asked to try again in a moment. */
export class CardsBusy extends Error {
  constructor() {
    super('Too many pictures are being made right now.');
  }
}

/**
 * Whether the asker has gone: the connection closed before an answer was sent (a newer choice, a
 * closed page). Not req.raw.destroyed: a request is destroyed as soon as its body has been read.
 */
export function askerGone(reply: { raw: ServerResponse }): () => boolean {
  let left = reply.raw.destroyed && !reply.raw.writableFinished;
  reply.raw.on('close', () => {
    if (!reply.raw.writableFinished) left = true;
  });
  return () => left;
}

/**
 * At most `atOnce` at a time and `maxWaiting` in line; more are turned away (CardsBusy). A freed
 * place goes straight to the next in line, so none can slip in between. One whose requester has
 * gone by its turn is skipped (null).
 */
export function createLimiter(atOnce: number, maxWaiting: number) {
  let running = 0;
  const line: (() => void)[] = [];
  const release = () => {
    const next = line.shift();
    if (next) next();
    else running -= 1;
  };
  return async function limit<T>(work: () => Promise<T>, gone: () => boolean): Promise<T | null> {
    if (running < atOnce) running += 1;
    else {
      if (line.length >= maxWaiting) throw new CardsBusy();
      await new Promise<void>((turn) => line.push(turn));
    }
    try {
      return gone() ? null : await work();
    } finally {
      release();
    }
  };
}

// shortcut: two cards at once in this process (Typst takes a core and ~60 MB each) and 20 in line;
// a shared limit when there is a second API instance.
const cards = createLimiter(2, 20);

/**
 * Makes one card, or null when the student has gone before its turn. The photo is read only when
 * its turn comes, so the line holds no pictures.
 */
export function renderCard(
  typst: string,
  input: CardInput,
  loadPhoto: () => Promise<Buffer>,
  gone: () => boolean,
): Promise<Buffer | null> {
  return cards(async () => {
    const work = await mkdtemp(join(tmpdir(), 'praxis-card-'));
    try {
      const photo = await sharp(await loadPhoto())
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
  }, gone);
}
