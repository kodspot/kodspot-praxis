import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { PhotoBusy, preparePhoto, preparePhotoFrom, refusalFor } from './photo-prepare.ts';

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

// Real compression, one photo at a time: on a busy CI machine a test passed 5 seconds (5.008 s,
// 16 Dec 2026) and its unfinished queue then failed the next one. The wait is longer; no check changed.
describe('preparePhoto', { timeout: 30_000 }, () => {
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

  it('refuses from the header what would need the whole image in memory at full size', async () => {
    // 16 bits per channel: no phone camera makes it, and it doubles the memory.
    const deep = await sharp({
      create: { width: 300, height: 300, channels: 3, background: '#808080' },
    })
      .png({ compressionLevel: 9 })
      .toColourspace('rgb16')
      .toBuffer();
    expect(await preparePhoto(deep)).toEqual({ ok: false, reason: 'too_large' });
    // A flat PNG is a few hundred KB, yet decodes at full size: over 16 MP, refused unread.
    const flat = await sharp({
      create: { width: 5000, height: 4000, channels: 3, background: '#fff' },
    })
      .png({ progressive: true })
      .toBuffer();
    expect(await preparePhoto(flat)).toEqual({ ok: false, reason: 'too_large' });
    // A progressive JPEG keeps all its coefficients in memory: same limit.
    const progressive = await sharp({
      create: { width: 5000, height: 4000, channels: 3, background: '#fff' },
    })
      .jpeg({ progressive: true })
      .toBuffer();
    expect(await preparePhoto(progressive)).toEqual({ ok: false, reason: 'too_large' });
  });

  it('names an iPhone HEIC photo, which the server cannot decode, so the student is told why', () => {
    expect(refusalFor({ format: 'heif', compression: 'hevc', width: 4032, height: 3024 })).toBe(
      'heic',
    );
    expect(refusalFor({ format: 'heif', compression: 'av1', width: 400, height: 300 })).toBeNull();
  });

  it('compresses one photo at a time, and past a short queue answers busy', async () => {
    const photo = await cameraPhoto(1600, 1200);
    const all = await Promise.allSettled(Array.from({ length: 5 }, () => preparePhoto(photo)));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    const busy = all.filter((r) => r.status === 'rejected');
    expect(busy).toHaveLength(2);
    expect(busy.every((r) => r.reason instanceof PhotoBusy)).toBe(true);
    // And it frees up afterwards.
    expect((await preparePhoto(photo)).ok).toBe(true);
  });

  it('loads a photo only when its turn comes, so waiting photos hold no memory', async () => {
    const photo = await cameraPhoto(1200, 900);
    const loaded: number[] = [];
    let running = 0;
    let most = 0;
    const load = (n: number) => async () => {
      loaded.push(n);
      running++;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 20));
      running--;
      return photo;
    };
    const all = await Promise.allSettled([1, 2, 3, 4].map((n) => preparePhotoFrom(load(n))));
    // One loaded at a time, in order; the fourth was refused busy without loading anything.
    expect(most).toBe(1);
    expect(loaded).toEqual([1, 2, 3]);
    expect(all[3]?.status).toBe('rejected');
    expect(await preparePhotoFrom(async () => null)).toBeNull();
  });
});
