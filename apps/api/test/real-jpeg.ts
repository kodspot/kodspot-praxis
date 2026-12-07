// A real, decodable JPEG for tests that upload photos: the server now compresses every photo
// (photo-prepare.ts), which needs pixels, not only a JPEG's marker structure. Extra segments (a
// phone's EXIF, say) are placed right after the start marker, where a camera writes them.
import sharp from 'sharp';

export async function realJpeg(
  width: number,
  height: number,
  extra: Buffer[] = [],
): Promise<Buffer> {
  const base = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 120, b: 60 } },
  })
    .jpeg()
    .toBuffer();
  return Buffer.concat([base.subarray(0, 2), ...extra, base.subarray(2)]);
}
