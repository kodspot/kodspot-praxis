// Photos on the device (J5.3): shrunk to at most 2048 px on the long side and re-encoded as JPEG
// before anything leaves the phone, which also drops EXIF and GPS (the server checks again).
import { ApiError, apiJson } from './api.ts';

const LONG_SIDE = 2048;
const QUALITY = 0.85;

export interface Photo {
  id: string;
  credit: string | null;
  capturedAt: string | null;
  late: boolean;
}

/** Decoding and encoding run off the main thread in the browser; only the drawing is here. */
export async function compressPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The photo could not be prepared.'))),
      'image/jpeg',
      QUALITY,
    ),
  );
}

/** Asks for a place, sends the bytes there, and has the server check and keep them. */
export async function uploadPhoto(recordId: string, file: File, credit: string): Promise<Photo> {
  const blob = await compressPhoto(file);
  const asked = await apiJson<{ mediaId: string; upload: { url: string; contentType: string } }>(
    `/api/records/${recordId}/photos`,
    'POST',
    {
      byteSize: blob.size,
      // A camera photo's file time is when it was taken; the server never trusts it for deadlines.
      capturedAt: new Date(file.lastModified || Date.now()).toISOString(),
      ...(credit.trim() ? { credit: credit.trim() } : {}),
    },
  );
  const sent = await fetch(asked.upload.url, {
    method: 'PUT',
    headers: { 'content-type': asked.upload.contentType },
    body: blob,
  });
  if (!sent.ok)
    throw new ApiError(sent.status, 'upload_failed', 'The photo did not upload. Try again.');
  return apiJson<Photo>(`/api/media/${asked.mediaId}/uploaded`, 'POST');
}
