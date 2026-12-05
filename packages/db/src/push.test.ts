import { createECDH } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isP256Point, vapidKeys } from './push.ts';

const secret = 's'.repeat(32);

describe('vapidKeys (ADR-0019)', () => {
  it('uses the keys from the environment when all three are set, and refuses a mismatched pair', () => {
    const pair = createECDH('prime256v1');
    pair.generateKeys();
    const publicKey = pair.getPublicKey().toString('base64url');
    const raw = pair.getPrivateKey();
    // 32 bytes always, as a key file holds it (the library drops a leading zero byte).
    const privateKey = Buffer.concat([Buffer.alloc(32 - raw.length), raw]).toString('base64url');
    const env = {
      APP_ENV: 'prod',
      AUTH_SECRET: secret,
      VAPID_PUBLIC_KEY: publicKey,
      VAPID_PRIVATE_KEY: privateKey,
      VAPID_SUBJECT: 'mailto:ops@example.com',
    };
    expect(vapidKeys(env)).toEqual({ publicKey, privateKey, subject: 'mailto:ops@example.com' });
    const other = createECDH('prime256v1');
    other.generateKeys();
    expect(() =>
      vapidKeys({ ...env, VAPID_PUBLIC_KEY: other.getPublicKey().toString('base64url') }),
    ).toThrow(/not the private half/);
  });

  it('tells a point on P-256 from 65 bytes that are not one', () => {
    const real = createECDH('prime256v1');
    real.generateKeys();
    expect(isP256Point(real.getPublicKey().toString('base64url'))).toBe(true);
    expect(isP256Point(`B${'A'.repeat(86)}`)).toBe(false);
    expect(isP256Point('')).toBe(false);
  });

  it('derives the same working pair on the PC every time, and none elsewhere', () => {
    const keys = vapidKeys({ APP_ENV: 'local', AUTH_SECRET: secret });
    expect(keys).toEqual(vapidKeys({ APP_ENV: 'local', AUTH_SECRET: secret }));
    expect(keys?.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(keys?.privateKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The public key is the private key's own.
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(keys?.privateKey ?? '', 'base64url'));
    expect(ecdh.getPublicKey().toString('base64url')).toBe(keys?.publicKey);
    expect(vapidKeys({ APP_ENV: 'local', AUTH_SECRET: 't'.repeat(32) })?.publicKey).not.toBe(
      keys?.publicKey,
    );
    expect(vapidKeys({ APP_ENV: 'dev', AUTH_SECRET: secret })).toBeNull();
  });
});
