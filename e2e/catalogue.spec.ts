// Journey J2 in the browser: the principal builds the catalogue; a duplicate under another name
// and case is refused; a professor without the grant can read but not change it.
import { randomBytes } from 'node:crypto';
import { type Page } from '@playwright/test';
import {
  expect,
  test,
  addVirtualAuthenticator,
  expectAccessible,
  idOf,
  makePerson,
  pageApi as api,
  signIn,
  choose,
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
  // An item whose value is empty still shows its words (review of 22a).
  await expect(sheet.getByLabel('Course', { exact: true })).toHaveText('No course yet');
  const code = `JR-${tag()}`;
  await sheet.getByLabel('Name', { exact: true }).fill('Jeera rice');
  await sheet.getByLabel('Code').fill(code);
  await sheet.getByRole('button', { name: 'Add an ingredient line' }).click();
  await choose(sheet.getByLabel('Ingredient 1'), { label: name });
  await sheet.getByLabel('Quantity').fill('10');
  await sheet.getByLabel('Mise en place').fill('dry roasted');
  await expectAccessible(page);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  // The code is kept in capitals (audit A52).
  await expect(page.getByRole('button', { name: new RegExp(code, 'i') })).toContainText(
    '1 ingredient',
  );
});

test('a professor changes the catalogue by default; a student reads it but cannot change it', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  // Recipes, ingredients and rates are the professors' by default (Kishan, 14 Dec 2026).
  await staff(page, request, String(baseURL), 'professor');
  await page.goto('/catalogue');
  await expect(page.getByRole('button', { name: 'Add a dish' }).first()).toBeVisible();
  // Someone without the permission sees the catalogue, says so, and has no way to change it.
  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, await makePerson(request, String(baseURL), 'student'));
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await pupil.goto('/catalogue');
  await expect(pupil.getByText('You can read the catalogue but not change it.')).toBeVisible();
  await expect(pupil.getByRole('button', { name: 'Add a dish' })).toHaveCount(0);
  await pupil.getByRole('tab', { name: 'Ingredients' }).click();
  await expect(pupil.getByRole('button', { name: 'Add an ingredient' })).toHaveCount(0);
});

test('a principal fills the Excel template, checks it, imports it, and exports the catalogue', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  const { default: readXlsxFile } = await import('read-excel-file/node');
  const { default: writeXlsxFile } = await import('write-excel-file/node');
  await staff(page, request, String(baseURL), 'principal');
  await page.goto('/catalogue');
  await page.getByRole('button', { name: 'Excel' }).click();
  const sheet = page.getByRole('dialog', { name: 'Excel import and export' });
  await expect(sheet.getByRole('button', { name: 'Download the template' })).toBeEnabled();
  await expectAccessible(page);

  // The template: the two sheets that are imported, empty but for their columns, and the guide.
  const downloaded = async (button: string) => {
    const download = page.waitForEvent('download');
    await sheet.getByRole('button', { name: button }).click();
    const file = await download;
    return {
      name: file.suggestedFilename(),
      sheets: await readXlsxFile(await file.path()),
    };
  };
  const template = await downloaded('Download the template');
  expect(template.name).toBe('catalogue-template.xlsx');
  expect(template.sheets.map((s) => s.sheet)).toEqual(['Ingredients', 'Dishes', 'How to fill']);
  expect(template.sheets[0]?.data).toEqual([['Name', 'Aliases', 'Unit', 'Category', 'Kind']]);

  // Filled in, as a person or an AI tool would, with one row that has a problem.
  const t = tag();
  const filled = await writeXlsxFile([
    {
      sheet: 'Ingredients',
      data: [
        ['Name', 'Aliases', 'Unit', 'Category'],
        [`Rice ${t}`, `chawal ${t}`, 'g', 'grain'],
        [`Ghee ${t}`, '', 'g', 'dairy'],
        [`Saffron ${t}`, '', 'handful', ''],
      ],
    },
    {
      sheet: 'Dishes',
      data: [
        template.sheets[1]?.data[0]?.map(String) ?? [],
        [`JR-${t}`, `Jeera rice ${t}`, 4, 20, '', '', '', `Chawal ${t}`, 300, 'g', 'washed'],
        [`JR-${t}`, '', '', '', '', '', '', `Ghee ${t}`, 20, 'g', ''],
      ],
    },
  ]).toBuffer();
  await sheet.locator('input[type="file"]').setInputFiles({
    name: 'filled.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: filled,
  });
  await expect(sheet.getByText('File: filled.xlsx')).toBeVisible();
  await sheet.getByRole('button', { name: 'Check the file' }).click();
  await expect(sheet.getByText('Ingredients: 2 new, 0 updated, 0 already there')).toBeVisible();
  await expect(sheet.getByText('Dishes: 1 new, 0 updated, 0 already there')).toBeVisible();
  await expect(sheet.getByText(/Ingredients, row 4: Unknown unit/)).toBeVisible();
  await expectAccessible(page);
  await sheet.getByRole('button', { name: 'Import 3 changes' }).click();
  await expect(sheet.getByRole('status')).toContainText('Imported');

  // The export holds the new dish, line by line, ready to edit and import next year.
  const exported = await downloaded('Export the catalogue');
  expect(exported.name).toMatch(/^catalogue-\d{4}-\d{2}-\d{2}\.xlsx$/);
  // The code comes back in capitals (audit A52).
  const dishRows = exported.sheets[1]?.data.filter((row) => row[0] === `JR-${t}`.toUpperCase());
  expect(dishRows?.map((row) => row[7])).toEqual([`Rice ${t}`, `Ghee ${t}`]);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: new RegExp(`JR-${t}`, 'i') })).toContainText(
    '2 ingredients',
  );
});

test('the Excel sheet says when the units could not be loaded, and tries again', async ({
  page,
  request,
  baseURL,
}) => {
  await staff(page, request, String(baseURL), 'principal');
  await page.route('**/api/catalogue/units', (route) => route.abort());
  await page.goto('/catalogue');
  await page.getByRole('button', { name: 'Excel' }).click();
  const sheet = page.getByRole('dialog', { name: 'Excel import and export' });
  // A network failure is retried three times first.
  await expect(sheet.getByText('The catalogue could not be loaded.')).toBeVisible({
    timeout: 20_000,
  });
  await expect(sheet.getByRole('button', { name: 'Download the template' })).toBeDisabled();
  await page.unroute('**/api/catalogue/units');
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect(sheet.getByRole('button', { name: 'Download the template' })).toBeEnabled();
  await expect(sheet.getByText('The catalogue could not be loaded.')).toBeHidden();
});

test('a recipe’s lines are compact rows: one opens at a time, a refused one opens itself, and a student reads it at a glance (Phase 16d)', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const t = tag();
  await staff(page, request, String(baseURL), 'professor');
  const listed = await api(page, 'GET', '/api/catalogue/units');
  const g =
    (Array.isArray(listed) ? listed : [])
      .map((u: unknown) => ({ id: idOf(u), code: String(Reflect.get(Object(u), 'code') ?? '') }))
      .find((u) => u.code === 'g')?.id ?? '';
  const ids: string[] = [];
  for (const name of ['Onion', 'Tomato', 'Paneer'])
    ids.push(
      idOf(
        await api(page, 'POST', '/api/catalogue/ingredients', {
          name: `${name} ${t}`,
          defaultUnitId: g,
        }),
      ),
    );
  const dish = `Paneer do-pyaaz ${t}`;
  await api(page, 'POST', '/api/catalogue/dishes', {
    code: `PD-${t}`,
    name: dish,
    basePax: 4,
    method: 'Saute the onions, add the masala, fold in the paneer.',
    lines: ids.map((ingredientId, i) => ({ ingredientId, quantity: 100 + i * 50, unitId: g })),
  });

  await page.goto('/catalogue');
  await page.getByRole('tab', { name: 'Dishes' }).click();
  await page.getByRole('button', { name: new RegExp(dish) }).click();
  const sheet = page.getByRole('dialog');
  const row = (name: string) => sheet.getByRole('button', { name: `${name} ${t}` });
  // Closed rows: no fields until one is opened, and one open at a time.
  await expect(sheet.getByLabel('Quantity')).toHaveCount(0);
  await row('Tomato').click();
  await expect(row('Tomato')).toHaveAttribute('aria-expanded', 'true');
  await row('Paneer').click();
  await expect(row('Tomato')).toHaveAttribute('aria-expanded', 'false');
  await expect(sheet.getByLabel('Quantity')).toHaveCount(1);
  await expectAccessible(page);
  // Changed and closed: the row shows it, and the keyboard is back on the row.
  await sheet.getByLabel('Quantity').fill('260');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(row('Paneer')).toContainText('260 g');
  await expect(row('Paneer')).toBeFocused();
  // Escape with a change not saved asks first, and keeping on loses nothing (16f acceptance).
  await page.keyboard.press('Escape');
  await expect(page.getByText('Your changes are not saved. Leave them?')).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(row('Paneer')).toContainText('260 g');
  await expect(row('Paneer')).toBeFocused();
  // Escape twice: the second is "no, go back", and the keyboard returns to the row.
  await page.keyboard.press('Escape');
  await expect(page.getByText('Your changes are not saved. Leave them?')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Your changes are not saved. Leave them?')).toHaveCount(0);
  await expect(row('Paneer')).toBeFocused();
  // A line the server refuses opens by itself with its message; the others stay closed.
  await row('Onion').click();
  await sheet.getByLabel('Quantity').fill('');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(row('Onion')).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet.getByLabel('Quantity')).toHaveCount(1);
  // In plain words, and the keyboard is taken to it (16f acceptance).
  await expect(sheet.getByText('Give a quantity above zero.')).toBeVisible();
  await expect(sheet.getByLabel('Quantity')).toBeFocused();
  await sheet.getByLabel('Quantity').fill('120');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByText('Saved.')).toBeVisible();

  // A student reads the recipe at a glance: its details and lines, no form.
  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, await makePerson(request, String(baseURL), 'student'));
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await pupil.goto('/catalogue');
  await pupil.getByRole('tab', { name: 'Dishes' }).click();
  await pupil.getByRole('button', { name: new RegExp(dish) }).click();
  const read = pupil.getByRole('dialog');
  await expect(read.getByText('260 g')).toBeVisible();
  await expect(
    read.getByText('Saute the onions, add the masala, fold in the paneer.'),
  ).toBeVisible();
  await expect(read.getByRole('textbox')).toHaveCount(0);
  await expectAccessible(pupil);
});

test('a recipe saved from a copy someone changed meanwhile is refused, and opened again it is theirs (audit A23)', async ({
  page,
  request,
  baseURL,
}) => {
  const t = tag();
  await staff(page, request, String(baseURL), 'professor');
  const listed = await api(page, 'GET', '/api/catalogue/units');
  const g =
    (Array.isArray(listed) ? listed : [])
      .map((u: unknown) => ({ id: idOf(u), code: String(Reflect.get(Object(u), 'code') ?? '') }))
      .find((u) => u.code === 'g')?.id ?? '';
  const salt = idOf(
    await api(page, 'POST', '/api/catalogue/ingredients', {
      name: `Black salt ${t}`,
      defaultUnitId: g,
    }),
  );
  const dish = `Masala chaas ${t}`;
  const body = {
    code: `MC-${t}`,
    name: dish,
    basePax: 4,
    lines: [{ ingredientId: salt, quantity: 5, unitId: g }],
  };
  const id = idOf(await api(page, 'POST', '/api/catalogue/dishes', body));
  await page.goto('/catalogue');
  await page.getByRole('tab', { name: 'Dishes' }).click();
  await page.getByRole('button', { name: new RegExp(dish) }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: `Black salt ${t}` })).toContainText('5 g');
  // Meanwhile a colleague saves the recipe with 8 g.
  const read = await api(page, 'GET', `/api/catalogue/dishes/${id}`);
  await api(page, 'PATCH', `/api/catalogue/dishes/${id}`, {
    ...body,
    lines: [{ ingredientId: salt, quantity: 8, unitId: g }],
    updatedAt: Reflect.get(Object(read), 'updatedAt'),
  });
  // This copy is older: its save is refused in words, and the colleague's recipe stands.
  await sheet.getByLabel('Name', { exact: true }).fill(`${dish}.`);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(
    sheet.getByText(/Someone else changed this recipe while you had it open/),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Leave them' }).click();
  await expect(sheet).toBeHidden();
  // Opened again, the form shows the recipe as it is now.
  await page.getByRole('button', { name: new RegExp(dish) }).click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: `Black salt ${t}` }),
  ).toContainText('8 g');
  // Offline, the fresh recipe cannot be read: said, with a way to try again, never a wait for ever.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.context().setOffline(true);
  await page.getByRole('button', { name: new RegExp(dish) }).click();
  await expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 20_000 });
  await page.context().setOffline(false);
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect(sheet.getByRole('button', { name: `Black salt ${t}` })).toContainText('8 g');
});

test('an ingredient saved from the list as it was read keeps what a colleague changed since (audit A63)', async ({
  page,
  request,
  baseURL,
}) => {
  const t = tag();
  await staff(page, request, String(baseURL), 'professor');
  const listed = await api(page, 'GET', '/api/catalogue/units');
  const g =
    (Array.isArray(listed) ? listed : [])
      .map((u: unknown) => ({ id: idOf(u), code: String(Reflect.get(Object(u), 'code') ?? '') }))
      .find((u) => u.code === 'g')?.id ?? '';
  const name = `Cumin ${t}`;
  const id = idOf(
    await api(page, 'POST', '/api/catalogue/ingredients', { name, defaultUnitId: g }),
  );
  await page.goto('/catalogue');
  await page.getByRole('tab', { name: 'Ingredients' }).click();
  const row = page.getByRole('button', { name: new RegExp(name) });
  await expect(row).toBeVisible();
  // Meanwhile a colleague gives it another name.
  await api(page, 'PATCH', `/api/catalogue/ingredients/${id}`, { aliases: [`jeera ${t}`] });
  // From the list as it was read, its category is set: only that changes.
  await row.click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Category').fill('Spice');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  const now = await api(page, 'GET', `/api/catalogue/ingredients?q=${encodeURIComponent(name)}`);
  expect((Array.isArray(now) ? now : []).find((i) => idOf(i) === id)).toMatchObject({
    aliases: [`jeera ${t}`],
    category: 'Spice',
  });
});
