// After `vite build`: a brotli and a gzip copy beside each build file worth compressing, for the
// API to send to browsers that take them (apps/api/src/modules/web.ts, preCompressed). The page
// itself is filled per college at request time, so it is not among them.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/** Text the browser runs or reads; fonts and images are compressed already. */
const COMPRESSIBLE = /\.(?:js|mjs|css|json|svg|webmanifest|txt)$/;
/** Below this, the copy saves less than a round trip's worth. */
const SMALLEST = 1024;

/** Writes the copies under `dir`; returns how many files got them. */
export function precompress(dir: string): number {
  let count = 0;
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const path = join(dir, name);
    if (!COMPRESSIBLE.test(name) || !statSync(path).isFile()) continue;
    const body = readFileSync(path);
    if (body.length < SMALLEST) continue;
    writeFileSync(
      `${path}.br`,
      brotliCompressSync(body, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
          [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
        },
      }),
    );
    writeFileSync(`${path}.gz`, gzipSync(body, { level: 9 }));
    count += 1;
  }
  return count;
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) throw new Error('Usage: node scripts/precompress.ts <build folder>');
  console.log(`Compressed copies of ${precompress(dir)} build files.`);
}
