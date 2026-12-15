// The college's courses in the browser (Kishan, 15 Dec 2026): the principal adds one, switches it
// off and removes it again; the list says what courses are for.
import { expect, test, expectAccessible, makePerson, staffWithPasskey, tag } from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a principal adds a course, switches it off and removes it', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  await staffWithPasskey(page, await makePerson(request, String(baseURL), 'principal'));
  await page.goto('/catalogue');
  await page.getByRole('tab', { name: 'Courses' }).click();
  await expect(page.getByText(/in the order they are served/)).toBeVisible();

  const name = `Chaat ${tag()}`;
  await page.getByRole('button', { name: 'Add a course' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Course name').fill(name);
  await expectAccessible(page);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row).toBeVisible();

  await row.getByRole('button', { name: `Edit ${name}` }).click();
  await sheet.getByRole('switch', { name: 'Offered' }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(row.getByText('Not offered')).toBeVisible();

  await row.getByRole('button', { name: `Edit ${name}` }).click();
  await sheet.getByRole('button', { name: 'Remove this course' }).click();
  await sheet.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(sheet).toBeHidden();
  await expect(row).toHaveCount(0);
});
