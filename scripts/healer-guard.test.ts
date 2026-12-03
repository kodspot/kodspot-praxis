import { expect, it } from 'vitest';
import { removedAssertions } from './healer-guard.ts';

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
  expect(removedAssertions(diff)).toEqual([
    "await expect(page.getByText('Saved')).toBeVisible();",
    'expect(total).toBe(3);',
  ]);
});

it('finds nothing in a diff that only adds', () => {
  expect(removedAssertions('+++ b/e2e/a.spec.ts\n+  expect(x).toBe(1);')).toEqual([]);
});
