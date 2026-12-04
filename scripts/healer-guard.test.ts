import { expect, it } from 'vitest';
import { weakenings } from './healer-guard.ts';

it('finds assertions a diff removed or changed, and ignores locator and wait changes', () => {
  const diff = [
    'diff --git a/e2e/a.spec.ts b/e2e/a.spec.ts',
    '--- a/e2e/a.spec.ts',
    '+++ b/e2e/a.spec.ts',
    "-  await page.getByRole('button', { name: 'Old' }).click();",
    "+  await page.getByRole('button', { name: 'New' }).click();",
    "-  await expect(page.getByText('Saved')).toBeVisible();",
    "+  await expect(page.getByText('Saved')).toBeVisible({ timeout: 10000 });",
    '-  expect(total).toBe(3);',
  ].join('\n');
  expect(weakenings(diff)).toEqual([
    "removed: await expect(page.getByText('Saved')).toBeVisible();",
    'removed: expect(total).toBe(3);',
  ]);
});

it('finds matchers that Prettier put on their own line, and expect.poll', () => {
  const diff = [
    '-  ).toBe(401);',
    '-    .not.toBeVisible();',
    '-    .poll(() => page.evaluate(() => navigator.onLine))',
    '-  await expect.poll(async () => count()).toBe(2);',
    "-  const name = 'toBe(';",
  ].join('\n');
  expect(weakenings(diff)).toEqual([
    'removed: ).toBe(401);',
    'removed: .not.toBeVisible();',
    'removed: .poll(() => page.evaluate(() => navigator.onLine))',
    'removed: await expect.poll(async () => count()).toBe(2);',
    "removed, not a locator or wait: const name = 'toBe(';",
  ]);
});

it('finds tests that were skipped, parked, marked to fail or focused', () => {
  const diff = [
    "+test.fixme('saves a record', async ({ page }) => {",
    "+  test.skip(browserName === 'webkit');",
    "+test.describe.only('sign-in', () => {",
    "+it.fail('counts', () => {});",
    '+  test.slow();',
    "+  testInfo.skip(browserName === 'webkit');",
    '+  test.info().fixme();',
  ].join('\n');
  expect(weakenings(diff)).toHaveLength(6);
});

it('finds a changed expected value inside a multi-line matcher, and a matcher after brackets', () => {
  const diff = [
    "-    actor_kind: 'platform',",
    '-  })).toBeVisible();',
    '-  });',
    '-',
    '-  // the old locator',
    "-  await page.locator('#save').click({ timeout: 5000 });",
  ].join('\n');
  expect(weakenings(diff)).toEqual([
    "removed, not a locator or wait: actor_kind: 'platform',",
    'removed: })).toBeVisible();',
  ]);
});

it('is not fooled by locator words inside strings, and finds an added early return', () => {
  const diff = [
    "-      message: 'Confirm with your passkey or authenticator code first.',",
    "-  await page.getByRole('button', { name: 'Check the rows' }).click();",
    '+  return;',
    "+  if (browserName === 'webkit') return;",
    "+  await page.getByText('return policy').click();",
  ].join('\n');
  expect(weakenings(diff)).toEqual([
    "removed, not a locator or wait: message: 'Confirm with your passkey or authenticator code first.',",
    'added: return;',
    "added: if (browserName === 'webkit') return;",
  ]);
});

it('finds nothing in a diff that only adds assertions', () => {
  expect(weakenings('+++ b/e2e/a.spec.ts\n+  expect(x).toBe(1);')).toEqual([]);
});
