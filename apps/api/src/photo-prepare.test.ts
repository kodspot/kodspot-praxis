import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { preparePhoto } from './photo-prepare.ts';

/** A camera-like photo: noisy, so it does not compress to nothing, with EXIF and a GPS position. */
async function cameraPhoto(width: number, height: number, format: 'jpeg' | 'png' = 'jpeg') {
  const noise = Buffer.alloc(width * height * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 251;
  const image = sharp(noise, { raw: { width, height, channels: 3 } }).withExif({
    IFD0: { Make: 'SyntheticCam', Model: 'Model X' },
    IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '15/1 51/1 0/1' },
  });
  return format === 'png' ? image.png().toBuffer() : image.jpeg({ quality: 95 }).toBuffer();
}

describe('preparePhoto', () => {
  it('shrinks a 12-megapixel camera photo to at most 2048 px, much smaller, with no metadata', async () => {
    const original = await cameraPhoto(4000, 3000);
    const prepared = await preparePhoto(original);
    if (!prepared.ok) throw new Error(prepared.reason);
    expect(prepared.photo.width).toBe(2048);
    expect(prepared.photo.height).toBe(1536);
    expect(prepared.photo.bytes.length).toBeLessThan(original.length / 3);
    const kept = await sharp(prepared.photo.bytes).metadata();
    expect(kept.format).toBe('jpeg');
    expect(kept.exif).toBeUndefined();
    expect(prepared.photo.bytes.includes(Buffer.from('SyntheticCam'))).toBe(false);
  });

  it('makes a small copy for lists, at most 640 px', async () => {
    const prepared = await preparePhoto(await cameraPhoto(1200, 1600));
    if (!prepared.ok) throw new Error(prepared.reason);
    expect(Math.max(prepared.thumb.width, prepared.thumb.height)).toBe(640);
    expect(prepared.thumb.bytes.length).toBeLessThan(prepared.photo.bytes.length);
    expect((await sharp(prepared.thumb.bytes).metadata()).exif).toBeUndefined();
  });

  it('never enlarges a small photo', async () => {
    const prepared = await preparePhoto(await cameraPhoto(800, 600));
    if (!prepared.ok) throw new Error(prepared.reason);
    expect([prepared.photo.width, prepared.photo.height]).toEqual([800, 600]);
  });

  it('takes an old phone original in another format (PNG) and stores a JPEG', async () => {
    const prepared = await preparePhoto(await cameraPhoto(900, 900, 'png'));
    if (!prepared.ok) throw new Error(prepared.reason);
    expect((await sharp(prepared.photo.bytes).metadata()).format).toBe('jpeg');
  });

  it('applies the camera orientation before the EXIF that held it is dropped', async () => {
    const turned = await sharp(await cameraPhoto(600, 400))
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const prepared = await preparePhoto(turned);
    if (!prepared.ok) throw new Error(prepared.reason);
    expect([prepared.photo.width, prepared.photo.height]).toEqual([400, 600]);
  });

  it('refuses what is not a photo, and a decompression bomb before decoding it', async () => {
    expect(await preparePhoto(Buffer.from('<svg onload="alert(1)"/>'))).toEqual({
      ok: false,
      reason: 'not_jpeg',
    });
    const bomb = await sharp({
      create: { width: 10_000, height: 10_000, channels: 3, background: '#000' },
    })
      .jpeg()
      .toBuffer();
    expect(await preparePhoto(bomb)).toEqual({ ok: false, reason: 'too_large' });
  });
});
