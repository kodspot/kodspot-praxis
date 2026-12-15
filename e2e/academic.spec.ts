// Setting up the college's structure in the browser (Kishan, 15 Dec 2026): every form explains
// itself, says what is missing in plain words, offers only the programme's semesters, and each
// item can be corrected or removed.
import { expect, test, expectAccessible, makePerson, staffWithPasskey, tag } from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a principal sets up a programme, corrects it, dates a semester and removes the dates', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  await staffWithPasskey(page, await makePerson(request, String(baseURL), 'principal'));
  await page.goto('/academic');
  await expect(page.getByRole('heading', { name: 'Programmes and batches' })).toBeVisible();
  await page.getByText('How the setup fits together').click();
  await expect(page.getByText(/Batch: the students who joined in one year/)).toBeVisible();

  const code = `T${tag()}`;
  const name = `Diploma ${code}`;
  await page.getByRole('button', { name: 'Add a programme' }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('How many semesters the whole programme has')).toBeVisible();
  await sheet.getByRole('button', { name: 'Save' }).click();
  // Plain words, never the checker's own ("Too small: expected string…").
  await expect(sheet.getByText('Required.').first()).toBeVisible();
  await expect(sheet.getByText(/Too small/)).toHaveCount(0);
  await sheet.getByLabel('Programme name').fill(name);
  await sheet.getByLabel('Short code').fill(code);
  await sheet.getByLabel('Number of semesters').fill('4');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();

  const card = page.getByRole('region', { name });
  await card.getByRole('button', { name: `Edit ${name}` }).click();
  await sheet.getByLabel('Programme name').fill(`${name} in Food Production`);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  const renamed = page.getByRole('region', { name: `${name} in Food Production` });
  await expect(renamed).toBeVisible();

  await renamed.getByRole('button', { name: 'Add a batch' }).click();
  await sheet.getByLabel('Batch name').fill('2026');
  await sheet.getByLabel('Course ends on').fill('2028-05-31');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();

  await renamed.getByRole('button', { name: 'Add a semester' }).click();
  const semester = sheet.getByLabel('Semester');
  await expect(semester.locator('option')).toHaveText([
    'Semester 1',
    'Semester 2',
    'Semester 3',
    'Semester 4',
  ]);
  await semester.selectOption({ label: 'Semester 2' });
  await sheet.getByLabel('Starts on').fill('2026-12-01');
  await sheet.getByLabel('Ends on').fill('2027-04-30');
  await expectAccessible(page);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();

  await renamed.getByRole('button', { name: /^Semester 2:/ }).click();
  await sheet.getByRole('button', { name: 'Remove these dates' }).click();
  await sheet.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(sheet).toBeHidden();
  await expect(renamed.getByRole('button', { name: /^Semester 2:/ })).toHaveCount(0);
});
