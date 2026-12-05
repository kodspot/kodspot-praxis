// Photos on the device (J5.3): shrunk to at most 2048 px on the long side and re-encoded as JPEG
// before anything leaves the phone, which also drops EXIF and GPS (the server checks again).
const LONG_SIDE = 2048;
const QUALITY = 0.85;

export interface Photo {
  id: string;
  credit: string | null;
  capturedAt: string | null;
  late: boolean;
}

/** Decoding and encoding run off the main thread in the browser; only the drawing is here. */
export async function compressPhoto(
  file: Blob,
  longSide = LONG_SIDE,
  quality = QUALITY,
): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The photo could not be prepared.'))),
      'image/jpeg',
      quality,
    ),
  );
}
