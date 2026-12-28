// A logo is decoded in the photo queue, one image at a time with the photos, so a few large logos
// sent together cannot take the API's memory (audit A95).
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { prepareLogo } from './brand-icons.ts';
import { inPhotoQueue, PhotoBusy } from './photo-prepare.ts';

describe('prepareLogo', () => {
  it('waits its turn in the photo queue, and past it answers busy', async () => {
    const logo = await sharp(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><circle cx="200" cy="100" r="80" fill="#2a5"/></svg>',
      ),
    )
      .png()
      .toBuffer();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    const busy = Array.from({ length: 3 }, () => inPhotoQueue(() => held));
    try {
      await expect(prepareLogo(logo)).rejects.toBeInstanceOf(PhotoBusy);
    } finally {
      release();
      await Promise.all(busy);
    }
    expect((await prepareLogo(logo)).ok).toBe(true);
  });
});
