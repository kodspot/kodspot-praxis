// Setting up the college's structure in the browser (Kishan, 15 Dec 2026): every form explains
// itself, says what is missing in plain words, offers only the programme's semesters, and each
// item can be corrected or removed.
import {
  expect,
  test,
  expectAccessible,
  makePerson,
  staffWithPasskey,
  tag,
  choose,
  expectOptions,
  idOf,
  pageApi as api,
} from './support.ts';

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
  await expectOptions(semester, ['Semester 1', 'Semester 2', 'Semester 3', 'Semester 4']);
  await choose(semester, { label: 'Semester 2' });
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

// Audit A14: after a warning about a course end, the confirmation saves the date now in the field,
// never the one warned about; and a changed field asks to save again first.
test('confirming a course end saves the corrected date, not the mistyped one', async ({
  page,
  request,
  baseURL,
}) => {
  // The shared local college holds many programmes: the page is long.
  test.slow();
  await staffWithPasskey(page, await makePerson(request, String(baseURL), 'principal'));
  const code = `C${tag()}`;
  const name = `Diploma ${code}`;
  await api(page, 'POST', '/api/academic/programmes', { name, code, durationSemesters: 4 });
  await page.goto('/academic');
  const sheet = page.getByRole('dialog');
  const card = page.getByRole('region', { name });
  await card.getByRole('button', { name: 'Add a batch' }).click();
  await sheet.getByLabel('Batch name').fill('Batch L');
  await sheet.getByLabel('Start year').fill('2015');
  // A slip of one digit: 2016 for 2026.
  await sheet.getByLabel('Course ends on').fill('2016-05-31');
  await sheet.getByRole('button', { name: 'Save' }).click();
  const confirm = sheet.getByRole('button', { name: 'The date is right: change it' });
  await expect(confirm).toBeVisible();
  await sheet.getByLabel('Course ends on').fill('2025-12-31');
  // The field changed: the warning's button goes, and Save checks the new date.
  await expect(confirm).toBeHidden();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(confirm).toBeVisible();
  await sheet.getByLabel('Course ends on').fill('2028-05-31');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await card.getByRole('button', { name: 'Edit Batch L' }).click();
  await expect(sheet.getByLabel('Course ends on')).toHaveValue('2028-05-31');
});

// Audit A51: a rename from a sheet opened before another principal corrected the course end sends
// the name only, so the corrected date stays.
test('renaming a batch from an older sheet keeps a course end corrected meanwhile', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  await staffWithPasskey(page, await makePerson(request, String(baseURL), 'principal'));
  const code = `R${tag()}`;
  const name = `Diploma ${code}`;
  const programmeId = idOf(
    await api(page, 'POST', '/api/academic/programmes', { name, code, durationSemesters: 4 }),
  );
  const batchId = idOf(
    await api(page, 'POST', '/api/academic/batches', {
      programmeId,
      name: 'Batch R',
      startYear: 2026,
      courseEndsOn: '2027-05-31',
    }),
  );
  await page.goto('/academic');
  const sheet = page.getByRole('dialog');
  const card = page.getByRole('region', { name });
  await card.getByRole('button', { name: 'Edit Batch R' }).click();
  await expect(sheet.getByLabel('Course ends on')).toHaveValue('2027-05-31');
  // Another principal corrects the year meanwhile.
  await api(page, 'PATCH', `/api/academic/batches/${batchId}`, { courseEndsOn: '2029-05-31' });
  await sheet.getByLabel('Batch name').fill('Batch R morning');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await card.getByRole('button', { name: 'Edit Batch R morning' }).click();
  await expect(sheet.getByLabel('Course ends on')).toHaveValue('2029-05-31');
});
