// CI guard for the healer agent (TEST_PLAN.md section 6): a commit whose subject starts with
// "test(heal):" may change locators and waits, never an assertion. It fails if such a commit
// removes or changes any line containing expect( in a test file.
//   node scripts/healer-guard.ts <base-ref>     checks every commit in <base-ref>..HEAD
import { execFileSync } from 'node:child_process';

const HEALER = /^test\(heal\):/;

/** The removed assertion lines in a unified diff (a changed line shows as removed then added). */
export function removedAssertions(diff: string): string[] {
  return diff
    .split('\n')
    .filter((line) => line.startsWith('-') && !line.startsWith('---') && line.includes('expect('))
    .map((line) => line.slice(1).trim());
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
    for (const removed of removedAssertions(diff)) problems.push(`${sha.slice(0, 7)}: ${removed}`);
  }
  if (problems.length > 0) {
    console.error(`A healer commit changed or removed assertions:\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log(
    `Healer guard: ${commits.length} commits checked, no assertion changed by a healer commit.`,
  );
}
