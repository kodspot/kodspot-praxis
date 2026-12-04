import { hash, verify } from '@node-rs/argon2';

// Argon2id with 19 MiB, 2 iterations, 1 lane (SECURITY.md section 2, OWASP's minimum).
// The algorithm is passed as its number: the library's enum is a const enum, which
// isolated modules cannot read. 2 = Argon2id.
const OPTIONS = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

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
