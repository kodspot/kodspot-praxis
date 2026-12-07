// Every dish photo is compressed here, whatever the phone sent (J5.3, ADR-0017): the phone shrinks
// it first when it can (apps/web/src/photo.ts), and an old phone that cannot sends the original,
// up to MAX_UPLOAD_BYTES. The server turns either into two JPEGs with no metadata at all (no EXIF,
// no GPS, no camera details): the photo, at most 2048 px on its long side, and a small copy for
// lists. Orientation is applied first, so nothing depends on the dropped EXIF.
import sharp, { type Metadata } from 'sharp';

// One image at a time and no decoded-image cache: the API runs in 256 to 512 MB.
sharp.cache(false);
sharp.concurrency(1);

/** Large enough for a 48-megapixel phone camera, small enough to refuse a decompression bomb. */
export const MAX_INPUT_PIXELS = 60_000_000;
const LONG_SIDE = 2048;
const THUMB_SIDE = 640;
const FORMATS = new Set(['jpeg', 'png', 'webp', 'heif']);

export interface Variant {
  bytes: Buffer;
  width: number;
  height: number;
}
export type Prepared =
  | { ok: true; photo: Variant; thumb: Variant }
  | { ok: false; reason: 'not_jpeg' | 'too_large' | 'damaged' };

export async function preparePhoto(input: Buffer): Promise<Prepared> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: false }).metadata();
  } catch {
    return { ok: false, reason: 'not_jpeg' };
  }
  if (!meta.format || !FORMATS.has(meta.format) || !meta.width || !meta.height)
    return { ok: false, reason: 'not_jpeg' };
  if (meta.width * meta.height > MAX_INPUT_PIXELS) return { ok: false, reason: 'too_large' };
  const make = async (side: number, quality: number): Promise<Variant> => {
    const { data, info } = await sharp(input, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error',
      sequentialRead: true,
    })
      .rotate()
      .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { bytes: data, width: info.width, height: info.height };
  };
  try {
    return { ok: true, photo: await make(LONG_SIDE, 80), thumb: await make(THUMB_SIDE, 72) };
  } catch {
    return { ok: false, reason: 'damaged' };
  }
}
