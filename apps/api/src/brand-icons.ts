// The college's logo and its app icons (Kishan, 16 Dec 2026; ADR-0030). A logo is cleaned once:
// flattened on white, its empty margin trimmed, at most 1024 px, kept as one JPEG (the printed
// journal reads it as it is). Every icon size a phone or browser asks for is made from one 1024 px
// master: the logo on white, or before there is one, the college's monogram drawn by Typst.
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { inPhotoQueue, MAX_FULL_DECODE_PIXELS } from './photo-prepare.ts';

const run = promisify(execFile);
const RENDER = fileURLToPath(new URL('../../../packages/render-templates/', import.meta.url));
const MASTER = 1024;
/** A maskable icon keeps the circle of 80% of its side: a logo fits a box inside it. */
const LOGO_BOX = 580;
const LOGO_MAX = 1024;
const LOGO_MIN = 96;
const DEFAULT_ACCENT = '#a84b1c';

/** The icons the manifest, the page head and iOS ask for. `rounded`: corners cut, for "any". */
export const ICONS = {
  'favicon-32.png': { size: 32, rounded: true },
  'icon-192.png': { size: 192, rounded: true },
  'icon-512.png': { size: 512, rounded: true },
  'maskable-512.png': { size: 512, rounded: false },
  'apple-180.png': { size: 180, rounded: false },
} as const;
export type IconFile = keyof typeof ICONS;
export const isIconFile = (name: string): name is IconFile => Object.hasOwn(ICONS, name);

/** Two letters of the name, skipping "of", "and", "the": "KLE Hotel Management" is KH. */
export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter((w) => /^[A-Za-z]/.test(w) && !['of', 'and', 'the'].includes(w.toLowerCase()))
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || 'P'
  );
}

/** Why a logo was refused, for the principal to fix. */
export type LogoRefusal = 'unreadable' | 'small' | 'blank';

/**
 * The uploaded image as the college's logo, or why it cannot be one. Only PNG, JPEG or WebP, by
 * their own bytes, not their label (an SVG may carry scripts); at most 16 megapixels, as for photos.
 * Any metadata goes with the re-encoding. Decoded in the photo queue, one image at a time with the
 * photos (audit A95); throws PhotoBusy past its short line.
 */
export function prepareLogo(
  bytes: Buffer,
): Promise<{ ok: true; logo: Buffer } | { ok: false; why: LogoRefusal }> {
  return inPhotoQueue(() => cleanLogo(bytes));
}

async function cleanLogo(
  bytes: Buffer,
): Promise<{ ok: true; logo: Buffer } | { ok: false; why: LogoRefusal }> {
  try {
    const meta = await sharp(bytes, { limitInputPixels: MAX_FULL_DECODE_PIXELS }).metadata();
    if (!['png', 'jpeg', 'webp'].includes(meta.format ?? '') || meta.depth !== 'uchar')
      return { ok: false, why: 'unreadable' };
    const flat = await sharp(bytes, { limitInputPixels: MAX_FULL_DECODE_PIXELS })
      .rotate()
      .flatten({ background: '#ffffff' })
      .toBuffer();
    // A white mark on a clear background vanishes on white: said, not kept as a blank square.
    const { channels } = await sharp(flat).stats();
    if (channels.every((c) => c.stdev < 1)) return { ok: false, why: 'blank' };
    // Trimmed of its plain margin, so the mark fills the space it is given.
    const trimmed = await sharp(flat)
      .trim({ background: '#ffffff', threshold: 12 })
      .toBuffer()
      .catch(() => flat);
    const size = await sharp(trimmed).metadata();
    if (!size.width || !size.height || Math.max(size.width, size.height) < LOGO_MIN)
      return { ok: false, why: 'small' };
    const logo = await sharp(trimmed)
      .resize({ width: LOGO_MAX, height: LOGO_MAX, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
      .toBuffer();
    return { ok: true, logo };
  } catch {
    return { ok: false, why: 'unreadable' };
  }
}

/** The 1024 px master: the logo centred on white, inside the maskable safe circle. */
export async function logoMaster(logo: Buffer): Promise<Buffer> {
  const mark = await sharp(logo)
    .resize({ width: LOGO_BOX, height: LOGO_BOX, fit: 'inside' })
    .toBuffer();
  return sharp({
    create: { width: MASTER, height: MASTER, channels: 4, background: '#ffffff' },
  })
    .composite([{ input: mark, gravity: 'centre' }])
    .png()
    .toBuffer();
}

/** The monogram master, drawn by Typst; without Typst (some tests), a plain one by sharp. */
export async function monogramMaster(
  typst: string | undefined,
  monogram: { initials: string; accent: string | null; demo: boolean },
): Promise<Buffer> {
  const accent = monogram.accent ?? DEFAULT_ACCENT;
  if (!typst)
    return sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${MASTER}" height="${MASTER}"><rect width="100%" height="100%" fill="${accent}"/></svg>`,
      ),
    )
      .png()
      .toBuffer();
  const work = await mkdtemp(join(tmpdir(), 'praxis-icon-'));
  try {
    // Values reach Typst as data, never as markup.
    await writeFile(
      join(work, 'icon.json'),
      JSON.stringify({ initials: monogram.initials, accent, demo: monogram.demo }),
    );
    await copyFile(join(RENDER, 'icon', 'icon.typ'), join(work, 'icon.typ'));
    await run(
      typst,
      [
        'compile',
        '--root',
        work,
        '--font-path',
        join(RENDER, 'fonts'),
        '--ignore-system-fonts',
        '--format',
        'png',
        '--ppi',
        '144',
        join(work, 'icon.typ'),
        join(work, 'icon.png'),
      ],
      { timeout: 20_000, maxBuffer: 1_048_576 },
    );
    return await readFile(join(work, 'icon.png'));
  } catch {
    // Typst failed: a plain icon rather than none, and no retry storm (it is cached).
    return monogramMaster(undefined, monogram);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** One icon from the master: full-bleed for maskable and iOS, round-cornered for the rest. */
export async function iconFrom(master: Buffer, file: IconFile): Promise<Buffer> {
  const { size, rounded } = ICONS[file];
  const resized = sharp(master).resize(size, size);
  if (!rounded) return resized.flatten({ background: '#ffffff' }).png().toBuffer();
  const radius = Math.round(size * 0.225);
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" ry="${radius}"/></svg>`,
  );
  return resized
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}
