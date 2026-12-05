// Journey J2 in the browser: the principal builds the catalogue; a duplicate under another name
// and case is refused; a professor without the grant can read but not change it.
import { randomBytes } from 'node:crypto';
import { type Page } from '@playwright/test';
import {
  expect,
  test,
  addVirtualAuthenticator,
  expectAccessible,
  makePerson,
  signIn,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

async function staff(
  page: Page,
  request: Parameters<typeof makePerson>[0],
  baseURL: string,
  role: 'principal' | 'professor',
) {
  await addVirtualAuthenticator(page);
  const person = await makePerson(request, baseURL, role);
  await signIn(page, person);
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
}

const tag = () => randomBytes(3).toString('hex');

test('a principal adds an ingredient and a dish that uses it; a duplicate alias is refused', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  await staff(page, request, String(baseURL), 'principal');
  await page.goto('/catalogue');
  await expect(page.getByRole('heading', { name: 'Catalogue', exact: true })).toBeVisible();

  const name = `Cumin seeds ${tag()}`;
  const alias = `jeera ${tag()}`;
  await page.getByRole('tab', { name: 'Ingredients' }).click();
  await page.getByRole('button', { name: 'Add an ingredient' }).first().click();
  let sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByLabel('Other names').fill(alias);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();

  // Found by its other name, in another case.
  await page.getByLabel('Search by name or any other name').fill(alias.toUpperCase());
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await expectAccessible(page);

  // The same thing under a new name, using the alias in capitals: refused, naming the item.
  await page.getByRole('button', { name: 'Add an ingredient' }).first().click();
  sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name', { exact: true }).fill(`Zeera ${tag()}`);
  await sheet.getByLabel('Other names').fill(alias.toUpperCase());
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByText(`Already in the catalogue as “${name}”.`).first()).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Dishes' }).click();
  await page.getByRole('button', { name: 'Add a dish' }).first().click();
  sheet = page.getByRole('dialog');
  const code = `JR-${tag()}`;
  await sheet.getByLabel('Name', { exact: true }).fill('Jeera rice');
  await sheet.getByLabel('Code').fill(code);
  await sheet.getByRole('button', { name: 'Add an ingredient line' }).click();
  await sheet.getByLabel('Ingredient 1').selectOption({ label: name });
  await sheet.getByLabel('Quantity').fill('10');
  await sheet.getByLabel('Mise en place').fill('dry roasted');
  await expectAccessible(page);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: new RegExp(code) })).toContainText('1 ingredient');
});

test('a professor without the grant reads the catalogue but cannot change it', async ({
  page,
  request,
  baseURL,
}) => {
  await staff(page, request, String(baseURL), 'professor');
  await page.goto('/catalogue');
  await expect(
    page.getByText('Only the principal, or a professor the principal has allowed'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a dish' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Ingredients' }).click();
  await expect(page.getByRole('button', { name: 'Add an ingredient' })).toHaveCount(0);
});
