// Web push keys (ADR-0019). The API hands the public key to browsers; the worker signs each push
// with the private key. Both read them here so they always agree.
import { createECDH, hkdfSync } from 'node:crypto';

export interface VapidKeys {
  /** The uncompressed P-256 point, base64url (65 bytes). */
  publicKey: string;
  /** The private scalar, base64url (32 bytes). */
  privateKey: string;
  /** mailto: or https:, for push services to reach the sender. */
  subject: string;
}

/**
 * From the environment; on the PC, derived from AUTH_SECRET, so a local env file made before push
 * existed works without a change. Elsewhere without keys, null: push is off and the inbox works.
 */
export function vapidKeys(env: {
  APP_ENV: string;
  AUTH_SECRET: string;
  VAPID_PUBLIC_KEY?: string | undefined;
  VAPID_PRIVATE_KEY?: string | undefined;
  VAPID_SUBJECT?: string | undefined;
}): VapidKeys | null {
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT)
    return {
      publicKey: env.VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT,
    };
  if (env.APP_ENV !== 'local') return null;
  const scalar = Buffer.from(hkdfSync('sha256', env.AUTH_SECRET, 'praxis', 'vapid-local', 32));
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(scalar);
  return {
    publicKey: ecdh.getPublicKey().toString('base64url'),
    privateKey: scalar.toString('base64url'),
    subject: 'mailto:praxis@mail.localhost',
  };
}
