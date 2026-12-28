// Files (ADR-0017): one place builds object keys, so code never writes a key by hand, and one
// interface hides where the bytes live. Disk for the PC and CI; S3 Mumbai for dev and prod.
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { createS3Storage } from './s3.ts';

export { cleanJpeg, type CleanJpeg } from './jpeg.ts';

/** What each kind of file is for decides its key prefix and, on S3, its lifecycle rule. */
export const MEDIA_PREFIX = {
  dish_photo: 'photos',
  selfie: 'selfies',
  consent_scan: 'consent',
  pdf_export: 'exports',
  share_image: 'shares',
  tenant_logo: 'branding',
  tenant_icon: 'branding',
  data_export: 'data-exports',
  profile_photo: 'profile-photos',
} as const;
export type MediaKind = keyof typeof MEDIA_PREFIX;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VARIANT = /^[a-z]{1,16}$/;

/** The key of a stored file: per college, then by kind, then the media row. */
export function keyFor(
  kind: MediaKind,
  tenantId: string,
  mediaId: string,
  variant: string,
): string {
  if (!UUID.test(tenantId) || !UUID.test(mediaId) || !VARIANT.test(variant))
    throw new Error('Bad key part');
  const extension = kind === 'pdf_export' ? 'pdf' : kind === 'data_export' ? 'zip' : 'jpg';
  return `${tenantId}/${MEDIA_PREFIX[kind]}/${mediaId}/${variant}.${extension}`;
}

/** A dish photo's small copy for lists, kept beside it (photos/<id>/thumb.jpg). */
export function thumbKey(objectKey: string): string | null {
  return objectKey.endsWith('/screen.jpg')
    ? objectKey.replace(/\/screen\.jpg$/, '/thumb.jpg')
    : null;
}

/** Every file a media row owns: the file itself and, for a dish photo, its small copy. Whatever
 * deletes a media row's file deletes all of these, so no copy outlives its photo. */
export function mediaFileKeys(objectKey: string): string[] {
  const thumb = thumbKey(objectKey);
  return thumb ? [objectKey, thumb] : [objectKey];
}

/** Where an upload lands before it is checked. On S3, objects here expire in 2 days. */
export function incomingKey(tenantId: string, mediaId: string): string {
  if (!UUID.test(tenantId) || !UUID.test(mediaId)) throw new Error('Bad key part');
  return `incoming/${tenantId}/${mediaId}`;
}

export interface Storage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** The bytes, or null when there is no such file. */
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
  /**
   * A file as it is read, for files too large to hold (a journal, a data bundle), or null when
   * there is no such file (audit A32).
   */
  stream(key: string): Promise<{ body: Readable; size: number } | null>;
  /** Keeps a file made as it is written, never holding all of it (audit A32). */
  putStream(key: string, chunks: AsyncIterable<Uint8Array>): Promise<void>;
}

/** Files under one folder. For the PC and CI only: the app refuses it outside local and test. */
export function createDiskStorage(root: string): Storage {
  const base = resolve(root);
  const pathOf = (key: string) => {
    const path = resolve(join(base, key));
    // Keys come from keyFor, but a path must never leave the folder whatever it is given.
    if (!path.startsWith(base + sep)) throw new Error('Key outside the storage folder');
    return path;
  };
  return {
    async put(key, bytes) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    },
    async get(key) {
      try {
        return await readFile(pathOf(key));
      } catch (error) {
        if (Reflect.get(Object(error), 'code') === 'ENOENT') return null;
        throw error;
      }
    },
    async remove(key) {
      await rm(pathOf(key), { force: true });
    },
    async stream(key) {
      const path = pathOf(key);
      try {
        const { size } = await stat(path);
        return { body: createReadStream(path), size };
      } catch (error) {
        if (Reflect.get(Object(error), 'code') === 'ENOENT') return null;
        throw error;
      }
    },
    async putStream(key, chunks) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, chunks);
    },
  };
}
export { createS3Storage, signV4, type S3Options } from './s3.ts';

/**
 * The store for this environment: a folder on the PC, S3 Mumbai when its settings are given, and
 * none otherwise (the file routes then say storage is unavailable).
 */
export function storageFor(env: {
  APP_ENV: string;
  STORAGE_REGION?: string | undefined;
  STORAGE_BUCKET?: string | undefined;
  STORAGE_ACCESS_KEY_ID?: string | undefined;
  STORAGE_SECRET_ACCESS_KEY?: string | undefined;
}): Storage | undefined {
  if (env.APP_ENV === 'local')
    return createDiskStorage(process.env.STORAGE_DIR ?? '.local/storage');
  if (
    !env.STORAGE_REGION ||
    !env.STORAGE_BUCKET ||
    !env.STORAGE_ACCESS_KEY_ID ||
    !env.STORAGE_SECRET_ACCESS_KEY
  )
    return undefined;
  return createS3Storage({
    region: env.STORAGE_REGION,
    bucket: env.STORAGE_BUCKET,
    accessKeyId: env.STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
  });
}
