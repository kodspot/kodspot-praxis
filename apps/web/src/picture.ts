// What a person shows (Kishan, 9 Dec 2026): their photo, else their avatar, else initials. The
// server decides what may be shown; this only turns its answer into what Avatar draws.
import { AVATARS, isAvatarKey } from '@praxis/shared';

export interface Picture {
  avatar: string | null;
  photoId: string | null;
}

/** Avatar's emoji or src, for a picture; the photo's address names its version, so a new photo
 * is fetched and an old one is never shown again. */
export function avatarProps(
  picture: Picture | null | undefined,
  photoUrl: (photoId: string) => string,
): { emoji?: string | null; src?: string | null } {
  if (!picture) return {};
  if (picture.photoId) return { src: photoUrl(picture.photoId) };
  return { emoji: isAvatarKey(picture.avatar) ? AVATARS[picture.avatar] : null };
}

export const ownPhoto = (photoId: string) => `/api/me/picture/photo?v=${photoId}`;
export const personPhoto = (personId: string) => (photoId: string) =>
  `/api/people/${personId}/photo?v=${photoId}`;

/** A file to the base64 JPEG the server takes: made small on the phone first (1024 px). */
export async function photoAsBase64(file: Blob, shrink: (f: Blob) => Promise<Blob>) {
  let small: Blob;
  try {
    small = await shrink(file);
  } catch {
    // The phone cannot read it: the server may, if it is small enough to send.
    small = file;
  }
  if (small.size > 500_000) throw new Error('too_large');
  const bytes = new Uint8Array(await small.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
