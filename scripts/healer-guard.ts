// CI guard for the healer agent (TEST_PLAN.md section 6): a commit whose subject starts with
// "test(heal):" may change locators and waits, never an assertion. It fails if such a commit
// removes or changes an assertion line in a test file, or skips, parks or narrows a test.
//   node scripts/healer-guard.ts <base-ref>     checks every commit in <base-ref>..HEAD
import { execFileSync } from 'node:child_process';

const HEALER = /^test\(heal\):/;
// expect(…), expect.poll(…), expect.soft(…), and a matcher Prettier moved to its own line:
// ").toBe(401);", ".not.toBeVisible()", ".resolves.toEqual(…)".
const ASSERTION = /\bexpect\b|^\s*\)*\s*\.(?:not\.|resolves\.|rejects\.)*(?:to[A-Z]\w*|poll)\(/;
const PARKED = /\b(?:test|it|describe)(?:\.describe)?\.(?:skip|fixme|fail|only)\b/;

/**
 * What a unified diff did to the tests that a healer may not do: assertion lines removed or
 * changed (a changed line shows as removed then added), and tests skipped, parked or focused.
 */
export function weakenings(diff: string): string[] {
  const found: string[] = [];
  for (const line of diff.split('\n')) {
    if (line.startsWith('---') || line.startsWith('+++')) continue;
    const text = line.slice(1).trim();
    if (line.startsWith('-') && ASSERTION.test(text)) found.push(`removed: ${text}`);
    if (line.startsWith('+') && PARKED.test(text)) found.push(`added: ${text}`);
  }
  return found;
}

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

if (import.meta.main) {
  const base = process.argv[2];
  if (!base) throw new Error('Usage: node scripts/healer-guard.ts <base-ref>');
  const commits = git('log', '--format=%H %s', `${base}..HEAD`).split('\n').filter(Boolean);
  const problems: string[] = [];
  for (const line of commits) {
    const [sha = '', ...subject] = line.split(' ');
    if (!HEALER.test(subject.join(' '))) continue;
    const diff = git(
      'show',
      '--format=',
      '--unified=0',
      sha,
      '--',
      'e2e',
      '**/*.spec.ts',
      '**/*.test.ts',
    );
    for (const problem of weakenings(diff)) problems.push(`${sha.slice(0, 7)}: ${problem}`);
  }
  if (problems.length > 0) {
    console.error(`A healer commit weakened the tests:\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log(
    `Healer guard: ${commits.length} commits checked, no assertion changed by a healer commit.`,
  );
}
