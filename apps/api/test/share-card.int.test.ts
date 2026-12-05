// The share cards look as designed (PLAN.md Phase 10: PNG snapshots of each card): each design in
// each size, made from fixed data and a fixed picture, compared at a fifth of its size with the
// baseline in packages/render-templates/share/baselines. A change to a design is meant: make new
// baselines with UPDATE_CARD_BASELINES=1 and look at them before committing.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
