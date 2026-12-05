import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { syntheticJpeg } from './fixtures.ts';
import { cleanJpeg, createDiskStorage, incomingKey, keyFor } from './index.ts';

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
