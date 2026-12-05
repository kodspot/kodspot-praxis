import { createECDH } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { vapidKeys } from './push.ts';

const secret = 's'.repeat(32);

describe('vapidKeys (ADR-0019)', () => {
  it('uses the keys from the environment when all three are set', () => {
    const env = {
      APP_ENV: 'prod',
      AUTH_SECRET: secret,
      VAPID_PUBLIC_KEY: 'p',
      VAPID_PRIVATE_KEY: 'k',
      VAPID_SUBJECT: 'mailto:ops@example.com',
    };
    expect(vapidKeys(env)).toEqual({
      publicKey: 'p',
      privateKey: 'k',
      subject: 'mailto:ops@example.com',
    });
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
