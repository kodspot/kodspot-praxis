// Checks an uploaded photo and removes everything but the picture (J5.3): a JPEG only, within a
// pixel limit, without EXIF, GPS, XMP, comments or any other metadata segment, wherever it sits
// (also between the scans of a progressive JPEG), and nothing after the end of the image (a
// phone's motion-photo video or secondary images). Works on the marker structure, so it needs no
// image library; the compressed picture data itself is copied unchanged.

export type CleanJpeg =
  | { ok: true; bytes: Buffer; width: number; height: number }
  | { ok: false; reason: 'not_jpeg' | 'too_large' | 'damaged' };

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
// Start-of-frame markers: baseline, extended, progressive, lossless (not DHT, JPG or DAC).
const FRAME = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);
// Kept: what decoding needs (tables, frame, restart interval) and APP0 (JFIF) and APP14 (Adobe
// colour transform). Every other APPn and every comment is dropped.
const KEEP = new Set([0xdb, 0xc4, 0xcc, 0xdd, 0xe0, 0xee, ...FRAME]);
const isRestart = (marker: number) => marker >= 0xd0 && marker <= 0xd7;

export function cleanJpeg(input: Uint8Array, maxPixels: number): CleanJpeg {
  const data = Buffer.from(input);
  if (data.length < 4 || data[0] !== 0xff || data[1] !== SOI)
    return { ok: false, reason: 'not_jpeg' };
  const out: Buffer[] = [data.subarray(0, 2)];
  let width = 0;
  let height = 0;
  let scanned = false;
  const done = (): CleanJpeg => {
    out.push(Buffer.from([0xff, EOI]));
    return { ok: true, bytes: Buffer.concat(out), width, height };
  };
  let at = 2;
  while (at + 2 <= data.length) {
    if (data[at] !== 0xff) return { ok: false, reason: 'damaged' };
    const marker = data[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    // The end of the image: anything after it is not kept.
    if (marker === EOI) return scanned ? done() : { ok: false, reason: 'damaged' };
    // Markers without a length.
    if (isRestart(marker) || marker === 0x01) {
      at += 2;
      continue;
    }
    if (at + 4 > data.length) return { ok: false, reason: 'damaged' };
    const length = data.readUInt16BE(at + 2);
    if (length < 2 || at + 2 + length > data.length) return { ok: false, reason: 'damaged' };
    if (FRAME.has(marker)) {
      if (length < 7) return { ok: false, reason: 'damaged' };
      height = data.readUInt16BE(at + 5);
      width = data.readUInt16BE(at + 7);
    }
    if (marker === SOS) {
      if (width === 0 || height === 0) return { ok: false, reason: 'damaged' };
      if (width * height > maxPixels) return { ok: false, reason: 'too_large' };
      out.push(data.subarray(at, at + 2 + length));
      at += 2 + length;
      // The compressed data runs to the next real marker: 0xFF00 is a data byte, RSTn belongs to
      // the scan, and repeated 0xFF are fill.
      let end = at;
      while (end < data.length) {
        if (data[end] === 0xff) {
          const next = data[end + 1];
          if (next === undefined) break;
          if (next === 0x00 || isRestart(next) || next === 0xff) {
            end += next === 0xff ? 1 : 2;
            continue;
          }
          break;
        }
        end += 1;
      }
      out.push(data.subarray(at, end));
      at = end;
      scanned = true;
      continue;
    }
    if (KEEP.has(marker)) out.push(data.subarray(at, at + 2 + length));
    at += 2 + length;
  }
  // Some cameras leave the end marker off: a complete scan is still a picture.
  return scanned ? done() : { ok: false, reason: 'damaged' };
}
