// CI guard for the healer agent (TEST_PLAN.md section 6): a commit whose subject starts with
// "test(heal):" may change locators and waits, never an assertion. It fails if such a commit
// removes or changes an assertion line in a test file, or skips, parks or narrows a test.
//   node scripts/healer-guard.ts <base-ref>     checks every commit in <base-ref>..HEAD
import { execFileSync } from 'node:child_process';

const HEALER = /^test\(heal\):/;
// expect(…), expect.poll(…), expect.soft(…), and a matcher Prettier moved to its own line:
// ").toBe(401);", "})).toBeVisible()", ".not.toBeVisible()", ".resolves.toEqual(…)".
const ASSERTION = /\bexpect\b|^\s*[)\]}]*\s*\.(?:not\.|resolves\.|rejects\.)*(?:to[A-Z]\w*|poll)\(/;
// Skip, fixme, fail and only, as modifiers of a test or describe block, or called at run time on
// testInfo or on the result of test.info.
const PARKED =
  /\b(?:test|it|describe)(?:\.describe)?\.(?:skip|fixme|fail|only)\b|\.(?:skip|fixme|fail)\(/;
// What a healer may change: locator, action and wait calls (".getByRole(", ".click(",
// "waitFor…(", "timeout:"), tested with the contents of strings removed, so a changed message
// such as "… first." never passes as a call. Also blank lines, comments and closing brackets.
const LOCATOR_OR_WAIT =
  /(?:\.|\b)(?:getBy\w+|locator|frameLocator|waitFor\w*|goto|click|dblclick|fill|press|pressSequentially|check|uncheck|selectOption|hover|focus|setInputFiles|dragTo|filter|nth|first|last)\(|\btimeout\s*:/;
const STRING = /(["'`])(?:\\.|(?!\1).)*\1/g;
const NEUTRAL = /^(?:$|\/\/|\/\*|\*|[)\]};,\s]+$)/;
// An added return, even behind an if, skips the rest of a test as surely as test.skip does.
const EARLY_RETURN = /\breturn\b/;

/**
 * What a unified diff did to the tests that a healer may not do: an assertion line removed or
 * changed (a changed line shows as removed then added), any other removed line that is not about
 * a locator or a wait (such as part of an expected value), and tests skipped, parked or focused.
 */
export function weakenings(diff: string): string[] {
  const found: string[] = [];
  for (const line of diff.split('\n')) {
    if (line.startsWith('---') || line.startsWith('+++')) continue;
    const text = line.slice(1).trim();
    if (line.startsWith('-')) {
      if (ASSERTION.test(text)) found.push(`removed: ${text}`);
      else if (!NEUTRAL.test(text) && !LOCATOR_OR_WAIT.test(text.replaceAll(STRING, '""')))
        found.push(`removed, not a locator or wait: ${text}`);
    }
    if (
      line.startsWith('+') &&
      (PARKED.test(text) || EARLY_RETURN.test(text.replaceAll(STRING, '""')))
    )
      found.push(`added: ${text}`);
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
