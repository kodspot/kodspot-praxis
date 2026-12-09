// What people read never talks about how the app was built (Kishan, 9 Dec 2026: "as each part is
// built" on a student's home screen, "comes in a later phase" when planning an outside activity).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = import.meta.dirname;
const files = readdirSync(dir).filter((f) => /^messages(-[\w-]+)?\.ts$/.test(f));

describe('screen text', () => {
  it('has message files to check', () => expect(files.length).toBeGreaterThan(5));
  it.each(files)('%s never mentions build phases or parts still to come', (file) => {
    const text = readFileSync(join(dir, file), 'utf8');
    expect(text).not.toMatch(/later phase|each part is built|coming soon|not built yet/i);
  });
});
