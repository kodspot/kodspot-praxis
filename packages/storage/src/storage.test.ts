import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { syntheticJpeg } from './fixtures.ts';
import { cleanJpeg, createDiskStorage, incomingKey, keyFor, mediaFileKeys } from './index.ts';

const TENANT = '0190a000-0000-7000-8000-000000000001';
const MEDIA = '0190a000-0000-7000-8000-000000000002';

const exif = (() => {
  const body = Buffer.from('Exif\0\0GPSLatitude 15.85 N GPSLongitude 74.50 E', 'latin1');
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
})();

describe('keyFor', () => {
  it('builds keys by college, kind and media row, and refuses anything else', () => {
    expect(keyFor('dish_photo', TENANT, MEDIA, 'screen')).toBe(
      `${TENANT}/photos/${MEDIA}/screen.jpg`,
    );
    expect(keyFor('pdf_export', TENANT, MEDIA, 'journal')).toBe(
      `${TENANT}/exports/${MEDIA}/journal.pdf`,
    );
    expect(keyFor('data_export', TENANT, MEDIA, 'bundle')).toBe(
      `${TENANT}/data-exports/${MEDIA}/bundle.zip`,
    );
    expect(incomingKey(TENANT, MEDIA)).toBe(`incoming/${TENANT}/${MEDIA}`);
    expect(() => keyFor('dish_photo', '../x', MEDIA, 'screen')).toThrow('Bad key part');
    expect(() => keyFor('dish_photo', TENANT, MEDIA, '../../etc')).toThrow('Bad key part');
  });
});

describe('cleanJpeg (J5.3)', () => {
  it('removes EXIF and GPS and keeps the picture', () => {
    const result = cleanJpeg(syntheticJpeg(640, 480, [exif]), 20_000_000);
    expect(result).toMatchObject({ ok: true, width: 640, height: 480 });
    if (!result.ok) return;
    expect(result.bytes.includes(Buffer.from('GPS'))).toBe(false);
    expect(result.bytes.includes(Buffer.from('Exif'))).toBe(false);
    expect(result.bytes.subarray(-5)).toEqual(Buffer.from([0x12, 0x34, 0x56, 0xff, 0xd9]));
  });

  it('refuses what is not a JPEG, a damaged one, and one past the pixel limit', () => {
    expect(cleanJpeg(Buffer.from('<svg onload="alert(1)"/>'), 1e7)).toEqual({
      ok: false,
      reason: 'not_jpeg',
    });
    expect(cleanJpeg(Buffer.from([0x89, 0x50, 0x4e, 0x47]), 1e7)).toEqual({
      ok: false,
      reason: 'not_jpeg',
    });
    expect(cleanJpeg(syntheticJpeg(640, 480).subarray(0, 30), 1e7)).toEqual({
      ok: false,
      reason: 'damaged',
    });
    expect(cleanJpeg(syntheticJpeg(5000, 5000), 20_000_000)).toEqual({
      ok: false,
      reason: 'too_large',
    });
  });
});

describe('createDiskStorage', () => {
  let root = '';
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('puts, gets and removes, and never leaves its folder', async () => {
    root = await mkdtemp(join(tmpdir(), 'praxis-storage-'));
    const storage = createDiskStorage(root);
    const key = keyFor('dish_photo', TENANT, MEDIA, 'screen');
    await storage.put(key, Buffer.from('hello'));
    expect((await storage.get(key))?.toString()).toBe('hello');
    await storage.remove(key);
    expect(await storage.get(key)).toBeNull();
    await expect(storage.put('../outside.txt', Buffer.from('x'))).rejects.toThrow('outside');
  });
});

describe('cleanJpeg: what hides around the picture', () => {
  it('drops anything after the end of the image, such as a motion-photo video with GPS', () => {
    const tail = Buffer.from('\0\0\0\x18ftypmp42 moov udta GPS 15.85N 74.50E', 'latin1');
    const result = cleanJpeg(Buffer.concat([syntheticJpeg(640, 480), tail]), 20_000_000);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bytes.includes(Buffer.from('GPS'))).toBe(false);
    expect(result.bytes.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
  });

  it('drops metadata between the scans of a progressive JPEG and keeps the scans', () => {
    const base = syntheticJpeg(640, 480);
    // Split before the end marker and insert an APP1 and a second scan.
    const eoi = base.length - 2;
    const secondScan = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0xab, 0xff, 0x00, 0xcd]);
    const progressive = Buffer.concat([
      base.subarray(0, eoi),
      exif,
      secondScan,
      base.subarray(eoi),
    ]);
    const result = cleanJpeg(progressive, 20_000_000);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bytes.includes(Buffer.from('GPS'))).toBe(false);
    // The second scan, with its stuffed 0xFF00, is kept as it was.
    expect(result.bytes.includes(secondScan)).toBe(true);
  });
});

describe('mediaFileKeys', () => {
  it('lists a dish photo with its small copy, so deleting one never leaves the other', () => {
    const photo = keyFor('dish_photo', TENANT, MEDIA, 'screen');
    expect(mediaFileKeys(photo)).toEqual([photo, `${TENANT}/photos/${MEDIA}/thumb.jpg`]);
    const selfie = keyFor('selfie', TENANT, MEDIA, 'original');
    expect(mediaFileKeys(selfie)).toEqual([selfie]);
  });
});

describe('createDiskStorage, streamed (audit A32)', () => {
  it('keeps a streamed file and reads it back as a stream, with its size', async () => {
    const root = await mkdtemp(join(tmpdir(), 'praxis-stream-'));
    try {
      const disk = createDiskStorage(root);
      const key = keyFor('data_export', TENANT, MEDIA, 'bundle');
      await disk.putStream(
        key,
        (async function* () {
          yield new Uint8Array([1, 2]);
          yield new Uint8Array([3]);
        })(),
      );
      const file = await disk.stream(key);
      expect(file?.size).toBe(3);
      const chunks: Buffer[] = [];
      for await (const chunk of file?.body ?? []) chunks.push(Buffer.from(chunk));
      expect(Buffer.concat(chunks)).toEqual(Buffer.from([1, 2, 3]));
      expect(await disk.stream(keyFor('data_export', TENANT, TENANT, 'bundle'))).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
