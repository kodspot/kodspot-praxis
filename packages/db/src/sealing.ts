// Sealing a secret that must be kept but never readable from the database alone (ADR-0008): an
// attendance window's secret at rest, a password-reset token on its way to the mail worker. The key
// comes from the environment only; the PC falls back to AUTH_SECRET.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** A 32-byte key for one purpose, derived from DATA_ENCRYPTION_KEY. */
export function sealingKey(
  env: { AUTH_SECRET: string; DATA_ENCRYPTION_KEY?: string | undefined },
  purpose: string,
): Buffer {
  return Buffer.from(
    hkdfSync('sha256', env.DATA_ENCRYPTION_KEY ?? env.AUTH_SECRET, 'praxis', purpose, 32),
  );
}

/** Seals a reset token in its email job (auth-notices.ts in the API) and opens it in the worker. */
export const resetTokenKey = (env: {
  AUTH_SECRET: string;
  DATA_ENCRYPTION_KEY?: string | undefined;
}) => sealingKey(env, 'password-reset-token');

/** AES-256-GCM, bound to `bound` (a row id), so a sealed value opens only for its own row: iv (12) | tag (16) | data. */
export function seal(key: Buffer, bound: string, data: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(bound));
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** Throws if the key, the row or the bytes are not the ones it was sealed with. */
export function unseal(key: Buffer, bound: string, sealed: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12), {
    authTagLength: 16,
  })
    .setAAD(Buffer.from(bound))
    .setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
}
