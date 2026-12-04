import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.ts';

describe('password hashing', () => {
  it('uses Argon2id with 19 MiB, 2 iterations and 1 lane', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('verifies the right password only', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(await verifyPassword({ hash: stored, password: 'correct horse battery' })).toBe(true);
    expect(await verifyPassword({ hash: stored, password: 'correct horse batterY' })).toBe(false);
  });

  it('treats a malformed stored hash as a wrong password', async () => {
    expect(await verifyPassword({ hash: 'not-a-hash', password: 'anything at all' })).toBe(false);
  });
});
