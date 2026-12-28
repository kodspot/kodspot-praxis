// The share cards look as designed (PLAN.md Phase 10: PNG snapshots of each card): each design in
// each size, made from fixed data and a fixed picture, compared at a fifth of its size with the
// baseline in packages/render-templates/share/baselines. A change to a design is meant: make new
// baselines with UPDATE_CARD_BASELINES=1 and look at them before committing.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { SHARE_TEMPLATES } from '@praxis/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { renderCard } from '../src/share-card.ts';

const typst = join('.local', 'typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
const BASELINES = join('packages', 'render-templates', 'share', 'baselines');
const update = process.env.UPDATE_CARD_BASELINES === '1';

/** A picture with the same pixels on every machine: two gradients and a disc. */
async function fixedPhoto(): Promise<Buffer> {
  const w = 1200;
  const h = 1500;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const inDisc = (x - 600) ** 2 + (y - 700) ** 2 < 380 ** 2;
      raw[i] = inDisc ? 236 : 150 + Math.round((x / w) * 80);
      raw[i + 1] = inDisc ? 196 : 90 + Math.round((y / h) * 70);
      raw[i + 2] = inDisc ? 120 : 60;
    }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/** A fifth-size picture's pixels, for a comparison that tolerates tiny rendering differences. */
const small = (image: Buffer, width: number, height: number) =>
  sharp(image)
    .resize(width / 5, height / 5)
    .removeAlpha()
    .raw()
    .toBuffer();

describe('share card designs (J9.1)', () => {
  it('match their baselines in each size', async () => {
    const photo = await fixedPhoto();
    await mkdir(BASELINES, { recursive: true });
    for (const size of ['feed', 'story'] as const)
      for (const template of SHARE_TEMPLATES) {
        const height = size === 'feed' ? 1350 : 1920;
        const card = await renderCard(
          typst,
          {
            template,
            size,
            dish: 'Masala dosa with coconut chutney',
            kind: 'Food production',
            date: '5 Dec 2026',
            college: 'Synthetic College of Hotel Management',
            student: 'Asha Synthetic',
          },
          () => Promise.resolve(photo),
          () => false,
        );
        if (!card) throw new Error('no card');
        const file = join(BASELINES, `${template}-${size}.png`);
        if (update) {
          await writeFile(
            file,
            await sharp(card)
              .resize(216, height / 5)
              .png()
              .toBuffer(),
          );
          continue;
        }
        expect(existsSync(file), `${file} is missing: make it with UPDATE_CARD_BASELINES=1`).toBe(
          true,
        );
        const [got, want] = await Promise.all([
          small(card, 1080, height),
          small(await sharp(file).toBuffer(), 1080, height),
        ]);
        expect(got.length).toBe(want.length);
        let total = 0;
        for (let i = 0; i < got.length; i++) total += Math.abs((got[i] ?? 0) - (want[i] ?? 0));
        // The mean difference per colour value, out of 255: JPEG and font smoothing stay well
        // under it; a moved block of text or another colour does not.
        expect(total / got.length, `${template}-${size} differs from its baseline`).toBeLessThan(3);
      }
  });
});

// The papers' own template, made as a picture so the letters can be compared.
async function pageOf(words: string) {
  const work = await mkdtemp(join(tmpdir(), 'praxis-glyphs-'));
  try {
    await writeFile(
      join(work, 'data.json'),
      JSON.stringify({
        kind: 'report',
        footer: words,
        title: words,
        subtitle: words,
        columns: [words],
        widths: [1],
        rows: [[words]],
        empty: words,
        college: { name: words, header: words, logo: null },
      }),
    );
    await copyFile(
      join('packages', 'render-templates', 'function', 'documents.typ'),
      join(work, 'documents.typ'),
    );
    await promisify(execFile)(typst, [
      'compile',
      '--root',
      work,
      '--font-path',
      join('packages', 'render-templates', 'fonts'),
      '--ignore-system-fonts',
      '--format',
      'png',
      join(work, 'documents.typ'),
      join(work, 'page-{p}.png'),
    ]);
    return await readFile(join(work, 'page-1.png'));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

describe('cards in Kannada and Devanagari (audit A30)', () => {
  it('print the letters, never the same empty box for each', async () => {
    const photo = await fixedPhoto();
    const card = async (template: (typeof SHARE_TEMPLATES)[number], words: string) => {
      const made = await renderCard(
        typst,
        {
          template,
          size: 'feed',
          dish: words,
          kind: words,
          date: '5 Dec 2026',
          college: words,
          student: words,
        },
        () => Promise.resolve(photo),
        () => false,
      );
      if (!made) throw new Error('no card');
      return made;
    };
    // A missing glyph prints the same box whatever the letter: words of other letters, as many of
    // them, would then make the same picture.
    for (const template of SHARE_TEMPLATES)
      for (const [one, other] of [
        ['ಕಮಲ ರವೆ', 'ನಗರ ಬದಲ'],
        ['कमल रवा', 'नगर बटर'],
      ] as const)
        expect(
          (await card(template, one)).equals(await card(template, other)),
          `${template}: ${one}`,
        ).toBe(false);
  });

  it('print the letters on the A4 papers too', async () => {
    expect((await pageOf('ಕಮಲ ರವೆ')).equals(await pageOf('ನಗರ ಬದಲ'))).toBe(false);
    expect((await pageOf('कमल रवा')).equals(await pageOf('नगर बटर'))).toBe(false);
  });
});
