// Every dish photo is compressed here, whatever the phone sent (J5.3, ADR-0017): the phone shrinks
// it first when it can (apps/web/src/photo.ts), and an old phone that cannot sends the original,
// up to MAX_UPLOAD_BYTES. The server turns either into two JPEGs with no metadata at all (no EXIF,
// no GPS, no camera details): the photo, at most 2048 px on its long side, and a small copy for
// lists. Orientation is applied, so nothing depends on the dropped EXIF.
//
// Memory is the risk (the API runs in 256 to 512 MB), so:
// - one photo at a time, with a short queue; past it the caller answers 503 and the phone retries;
// - the header is read first, and anything whose decoding could need the whole image in memory at
//   full size is refused before a single pixel is decoded;
// - the original is decoded once, shrunk while it is read (a baseline JPEG decodes at 1/2, 1/4 or
//   1/8 size directly), and everything else is done on the 2048 px result.
import sharp, { type Metadata } from 'sharp';

sharp.cache(false);
// libvips threads per image; images themselves are queued below.
sharp.concurrency(2);

/** A 48-megapixel phone camera's JPEG, read in a stream and shrunk on load. */
export const MAX_JPEG_PIXELS = 60_000_000;
/** Formats that decode at full size (PNG, WebP, AVIF) and progressive JPEGs: kept small. */
export const MAX_FULL_DECODE_PIXELS = 16_000_000;
const LONG_SIDE = 2048;
const THUMB_SIDE = 640;
const QUEUE = 3;

export interface Variant {
  bytes: Buffer;
  width: number;
  height: number;
}
export type Refusal = 'not_jpeg' | 'too_large' | 'damaged' | 'heic';
export type Prepared =
  { ok: true; photo: Variant; thumb: Variant } | { ok: false; reason: Refusal };

/** The queue is full: answer 503, and the phone sends the photo again a little later. */
export class PhotoBusy extends Error {}

/** Refuses from the header alone what cannot be decoded safely, or at all. */
export function refusalFor(
  meta: Partial<
    Pick<Metadata, 'format' | 'compression' | 'width' | 'height' | 'depth' | 'isProgressive'>
  >,
): Refusal | null {
  if (!meta.format || !meta.width || !meta.height) return 'not_jpeg';
  if (meta.format === 'heif' && meta.compression === 'hevc') return 'heic';
  if (!['jpeg', 'png', 'webp', 'heif'].includes(meta.format)) return 'not_jpeg';
  // 8 bits per channel only: 16-bit images double the memory and no phone camera makes them.
  if (meta.depth !== undefined && meta.depth !== 'uchar') return 'too_large';
  const pixels = meta.width * meta.height;
  const streamed = meta.format === 'jpeg' && !meta.isProgressive;
  return pixels > (streamed ? MAX_JPEG_PIXELS : MAX_FULL_DECODE_PIXELS) ? 'too_large' : null;
}

async function prepare(input: Buffer): Promise<Prepared> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: false }).metadata();
  } catch {
    return { ok: false, reason: 'not_jpeg' };
  }
  const refusal = refusalFor(meta);
  if (refusal) return { ok: false, reason: refusal };
  try {
    // A 2048 px square box fits the photo whichever way it is turned, so shrinking can come
    // before turning; the turn is then done on the small copy, never on the original.
    const shrunk = await sharp(input, {
      limitInputPixels: MAX_JPEG_PIXELS,
      failOn: 'error',
      sequentialRead: true,
    })
      .resize({ width: LONG_SIDE, height: LONG_SIDE, fit: 'inside', withoutEnlargement: true })
      .withMetadata(meta.orientation ? { orientation: meta.orientation } : {})
      .jpeg({ quality: 95 })
      .toBuffer();
    const { data, info } = await sharp(shrunk)
      .rotate()
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    const small = await sharp(data)
      .resize({ width: THUMB_SIDE, height: THUMB_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 72, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return {
      ok: true,
      photo: { bytes: data, width: info.width, height: info.height },
      thumb: { bytes: small.data, width: small.info.width, height: small.info.height },
    };
  } catch {
    return { ok: false, reason: 'damaged' };
  }
}

let tail: Promise<unknown> = Promise.resolve();
let waiting = 0;

/**
 * Runs `work` when its turn comes, one at a time; throws PhotoBusy when QUEUE are already waiting.
 * A photo's bytes are loaded inside `work`, so a waiting photo holds no memory.
 */
export function inPhotoQueue<T>(work: () => Promise<T>): Promise<T> {
  if (waiting >= QUEUE) return Promise.reject(new PhotoBusy('busy'));
  waiting++;
  const run = tail.then(work);
  tail = run
    .catch(() => undefined)
    .finally(() => {
      waiting--;
    });
  return run;
}

/** Loads a photo's bytes in its turn and compresses them; null when there are none. */
export function preparePhotoFrom(load: () => Promise<Buffer | null>): Promise<Prepared | null> {
  return inPhotoQueue(async () => {
    const bytes = await load();
    return bytes ? prepare(bytes) : null;
  });
}

/** Compresses bytes already in memory, in the same queue. */
export function preparePhoto(input: Buffer): Promise<Prepared> {
  return inPhotoQueue(() => prepare(input));
}
