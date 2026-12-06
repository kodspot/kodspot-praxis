import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { precompress } from './precompress.ts';

it('writes brotli and gzip copies of the build text files, and only of those', () => {
  const dist = mkdtempSync(join(tmpdir(), 'praxis-precompress-'));
  mkdirSync(join(dist, 'assets'));
  const script = 'export const answer = 42;\n'.repeat(200);
  writeFileSync(join(dist, 'assets', 'index-1234.js'), script);
  writeFileSync(join(dist, 'sw.js'), script);
  writeFileSync(join(dist, 'assets', 'tiny-1234.js'), 'export {};');
  writeFileSync(join(dist, 'assets', 'font-1234.woff2'), Buffer.alloc(4096, 7));
  writeFileSync(join(dist, 'index.html'), `<html>${' '.repeat(4096)}</html>`);

  expect(precompress(dist)).toBe(2);
  for (const file of [join(dist, 'assets', 'index-1234.js'), join(dist, 'sw.js')]) {
    expect(brotliDecompressSync(readFileSync(`${file}.br`)).toString()).toBe(script);
    expect(gunzipSync(readFileSync(`${file}.gz`)).toString()).toBe(script);
  }
  // Too small, already compressed, or filled per college at request time: left alone.
  for (const file of ['assets/tiny-1234.js', 'assets/font-1234.woff2', 'index.html'])
    expect(existsSync(join(dist, `${file}.br`))).toBe(false);
});
