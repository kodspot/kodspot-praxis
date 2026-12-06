import { createHash } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

// Argon2id with 19 MiB, 2 iterations, 1 lane (SECURITY.md section 2, OWASP's minimum).
// The algorithm is passed as its number: the library's enum is a const enum, which
// isolated modules cannot read. 2 = Argon2id.
const OPTIONS = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/**
 * Whether Have I Been Pwned knows this password, for passwords set outside the auth library's own
 * endpoints (the invite link). Only the first 5 characters of its SHA-1 leave the server.
 */
export async function isBreached(password: string, signal?: AbortSignal): Promise<boolean> {
  const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase();
  const response = await fetch(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
    headers: { 'Add-Padding': 'true' },
    // Only that host answers: a redirect elsewhere is a failure, not a place to send the prefix.
    redirect: 'error',
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw new Error(`Breach check failed: HTTP ${response.status}`);
  const suffix = sha1.slice(5);
  return (await response.text())
    .split('\n')
    .some((line) => line.startsWith(suffix) && !line.trim().endsWith(':0'));
}

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword({
  hash: stored,
  password,
}: {
  hash: string;
  password: string;
}): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    // A malformed stored hash never signs anyone in.
    return false;
  }
}
