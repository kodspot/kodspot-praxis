// Kishan's walk-through of 15 Dec 2026: a professor's home explains how a practical runs; a dish
// added without a code gets the next free one of its course; "Show only archived" shows just those.
import {
  expect,
  test,
  expectAccessible,
  makePerson,
  staffWithPasskey,
  tag,
  choose,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a professor sees how a practical runs, and can hide it', async ({
  page,
  request,
  baseURL,
}) => {
  await staffWithPasskey(page, await makePerson(request, String(baseURL), 'professor'));
  const guide = page.getByRole('region', { name: 'How a practical runs' });
  await expect(guide).toBeVisible();
  await expect(guide.getByText('1. Plan the practical')).toBeVisible();
  await expectAccessible(page);
  await guide.getByRole('button', { name: 'Hide this guide' }).click();
  await expect(guide).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'How a practical runs' })).toHaveCount(0);
});

test('a dish added without a code gets its course’s next free one; archived items show alone', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  await staffWithPasskey(page, await makePerson(request, String(baseURL), 'principal'));
  await page.goto('/catalogue');
  const name = `Tomato shorba ${tag()}`;
  await page.getByRole('button', { name: 'Add a dish' }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText(/Leave it empty and Praxis gives the next free one/)).toBeVisible();
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await choose(sheet.getByLabel('Course'), { label: 'Soup' });
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText(/SOU-\d{2}/);

  // Archive it: it leaves the list, and shows alone under "Show only archived".
  await row.getByRole('button').first().click();
  await sheet.getByRole('button', { name: 'Archive' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: name })).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show only archived' }).click();
  await expect(page.getByText(/no longer offered for new practicals/)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a dish' })).toHaveCount(0);
});
