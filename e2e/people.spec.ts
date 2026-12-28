// Journey J1 in the browser: the principal adds and imports people; an invite email (caught by
// Mailpit) lets a new student set their password; a professor cannot manage people.
import { randomBytes } from 'node:crypto';
import { type Page } from '@playwright/test';
import {
  expect,
  test,
  addVirtualAuthenticator,
  expectAccessible,
  mailMatching,
  makePerson,
  pageApi as api,
  signIn,
  todayInCollege,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

/** Signs a staff member in; their forced first step is adding a passkey. */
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
  return person;
}

/** The invite link from the newest email to this address, as Mailpit caught it. */
const inviteLink = (request: Parameters<typeof makePerson>[0], to: string) =>
  mailMatching(request, to, /https?:\/\/\S+\/welcome#[\w-]+/);

const someEmail = () => `student-${randomBytes(5).toString('hex')}@example.com`;
const nineteenYearsAgo = () => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - 19);
  return d.toISOString().slice(0, 10);
};

test('a principal adds a student; the invite link sets their password, then the notice comes first', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  // Two people, a passkey, an email round trip: more than the default 30 seconds.
  test.slow();
  await staff(page, request, String(baseURL), 'principal');
  await page.getByRole('button', { name: 'Add people' }).click();
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  await expectAccessible(page);

  const email = someEmail();
  await page.getByRole('button', { name: 'Add a person' }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Full name').fill('Asha Synthetic');
  await sheet.getByLabel('Email').fill(email);
  await sheet.getByLabel('URN').fill(`URN-${randomBytes(3).toString('hex')}`);
  await sheet.getByLabel('Date of birth').fill(nineteenYearsAgo());
  const batch = sheet.getByLabel('Batch', { exact: true });
  await batch.click();
  await page.getByRole('listbox').getByRole('option').nth(1).click();
  await expect(batch).not.toHaveText('Choose later');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet.getByText('The invite email is on its way')).toBeVisible();
  // The form is cleared for the next person, its lists too (review of 22a).
  await expect(batch).toHaveText('Choose later');
  await page.keyboard.press('Escape');
  await expect(page.getByText(email)).toBeVisible();

  const link = await inviteLink(request, email);
  const student = await browser.newContext();
  try {
    const tab = await student.newPage();
    await tab.goto(link);
    await expect(tab.getByRole('heading', { name: 'Choose your password' })).toBeVisible();
    // The token is wiped from the address bar once read.
    expect(tab.url()).not.toContain('#');
    await tab.getByLabel('New password', { exact: true }).fill('a-chosen-password-2026');
    await tab.getByLabel('New password again').fill('a-chosen-password-2026');
    await tab.getByRole('button', { name: 'Save password' }).click();
    await expect(tab.getByRole('heading', { name: 'You are all set' })).toBeVisible();
    await tab.getByRole('button', { name: 'Go to sign in' }).click();
    await signIn(tab, { email, password: 'a-chosen-password-2026' });
    await expect(tab.getByRole('heading', { name: 'Before you start' })).toBeVisible();
    // The parent's letter is the college's choice, off by default (ADR-0029).
    await expect(tab.getByText('your college may ask for a letter from your parent')).toBeVisible();
    await expectAccessible(tab);
    await tab.getByRole('button', { name: 'I have read this' }).click();
    await expect(tab.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  } finally {
    await student.close();
  }
});

test('a principal imports a class from pasted rows; a second check finds everyone there', async ({
  page,
  request,
  baseURL,
}) => {
  await staff(page, request, String(baseURL), 'principal');
  await page.goto('/people/import');
  const good = someEmail();
  const rows = [
    'name,email,urn,date_of_birth',
    `Ravi Synthetic,${good},URN-${randomBytes(3).toString('hex')},${nineteenYearsAgo()}`,
    `Bad Row,not-an-email,URN-bad,${nineteenYearsAgo()}`,
  ].join('\n');
  await page.getByLabel('Rows').fill(rows);
  await page.getByRole('button', { name: 'Check the rows' }).click();
  await expect(page.getByText('Email: Enter a valid email address.')).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 person' }).click();
  await expect(page.getByText('1 added. Each gets an invite email.')).toBeVisible();
  await page.getByRole('button', { name: 'Check the rows' }).click();
  // Rows to fix come first; those already here wait behind a button (Kishan, 15 Dec 2026).
  await expect(page.getByText('1 row needs fixing · 0 new · 1 already here')).toBeVisible();
  await page.getByRole('button', { name: 'Show the 1 already here' }).click();
  await expect(page.getByText('Already here', { exact: true })).toBeVisible();
  await expectAccessible(page);
});

test('a professor cannot add or import people', async ({ page, request, baseURL }) => {
  await staff(page, request, String(baseURL), 'professor');
  await page.goto('/people');
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a person' })).toHaveCount(0);
  await page.goto('/people/import');
  await expect(page.getByText('Only the principal can import people.')).toBeVisible();
});

test('a principal finds a person by search and edits them out of it; a long search is cut, not refused (review, 5 Dec 2026)', async ({
  page,
  request,
  baseURL,
}) => {
  await staff(page, request, String(baseURL), 'principal');
  const pupil = await makePerson(request, String(baseURL), 'student');
  await page.goto('/people');
  // Longer than the API takes: cut to 100, so the list answers instead of failing.
  await page.getByLabel('Search by name, email or URN').fill('x'.repeat(150));
  await expect(page.getByText('No one matches that search.')).toBeVisible();
  await page.getByLabel('Search by name, email or URN').fill(pupil.email);
  // In the list, not the account button in the rail, which carries the signed-in name too.
  await page
    .getByRole('main')
    .getByRole('button', { name: /Synthetic/ })
    .click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Email').fill(someEmail());
  await sheet.getByRole('button', { name: 'Save changes' }).click();
  // The search no longer matches them; their sheet stays open with the result.
  await expect(sheet.getByText('Saved.')).toBeVisible();
});

test('a principal imports people from an Excel file and exports the list without dates of birth', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  const { default: readXlsxFile } = await import('read-excel-file/node');
  const { default: writeXlsxFile } = await import('write-excel-file/node');
  await staff(page, request, String(baseURL), 'principal');
  await page.goto('/people');
  await page.getByRole('button', { name: 'Import and export' }).click();
  await expect(page.getByRole('heading', { name: 'Import and export' })).toBeVisible();

  const downloaded = async (button: string) => {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: button }).click();
    const file = await download;
    return { name: file.suggestedFilename(), sheets: await readXlsxFile(await file.path()) };
  };
  const template = await downloaded('Download the template');
  expect(template.name).toBe('people-template.xlsx');
  expect(template.sheets.map((s) => s.sheet)).toEqual(['People', 'How to fill']);
  const header = template.sheets[0]?.data[0]?.map(String) ?? [];
  expect(header.slice(0, 4)).toEqual(['Name', 'Email', 'URN', 'Date of birth']);

  // The date of birth typed as a real Excel date, as most people will.
  const email = someEmail();
  const filled = await writeXlsxFile([
    {
      sheet: 'People',
      data: [
        header,
        [
          'Meera Synthetic',
          email,
          `URN-${randomBytes(3).toString('hex')}`,
          { value: new Date(`${nineteenYearsAgo()}T00:00:00Z`), type: Date, format: 'dd/mm/yyyy' },
          '',
          '',
          'student',
          '',
        ],
      ],
    },
  ]).toBuffer();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'class.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: filled,
  });
  await expect(page.getByLabel('Rows')).toHaveValue(new RegExp(nineteenYearsAgo()));
  await page.getByRole('button', { name: 'Check the rows' }).click();
  await expect(page.getByText('New', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 person' }).click();
  await expect(page.getByText('1 added. Each gets an invite email.')).toBeVisible();
  await expectAccessible(page);

  const exported = await downloaded('Export to Excel');
  expect(exported.name).toMatch(/^people-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const rows = exported.sheets[0]?.data ?? [];
  const meera = rows.find((r) => r[1] === email);
  expect(meera?.slice(0, 4)).toEqual(['Meera Synthetic', email, expect.any(String), null]);
  expect(meera?.[6]).toBe('student');
});

test('a parent letter starts from what the last one allowed, so adding one purpose keeps the others (audit A55)', async ({
  page,
  request,
  baseURL,
}) => {
  await staff(page, request, String(baseURL), 'principal');
  const student = await makePerson(request, String(baseURL), 'student');
  const name = `Minor ${randomBytes(3).toString('hex')}`;
  const sixteen = new Date();
  sixteen.setUTCFullYear(sixteen.getUTCFullYear() - 16);
  const today = todayInCollege();
  await api(page, 'PATCH', `/api/people/${student.id}`, {
    name,
    dateOfBirth: sixteen.toISOString().slice(0, 10),
  });
  // An earlier letter allowed the profile photo.
  await api(page, 'POST', `/api/people/${student.id}/parent-letter`, {
    letterOn: today,
    verified: true,
    purposes: [{ purpose: 'profile_photo', given: true }],
  });
  await page.goto('/people');
  await page.getByLabel('Search').fill(name);
  await page.getByRole('button', { name: new RegExp(name) }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('switch', { name: 'Profile photo' })).toBeChecked();
  // The new letter adds sharing only.
  await sheet.getByRole('switch', { name: 'Share their dishes on social media' }).click();
  await sheet.getByLabel('Date on the letter').fill(today);
  await sheet.getByRole('switch', { name: /I checked the letter/ }).click();
  await sheet.getByRole('button', { name: 'Record the letter' }).click();
  await expect(sheet.getByText('Recorded.')).toBeVisible();
  const privacy: unknown = await api(page, 'GET', `/api/people/${student.id}/privacy`);
  expect(privacy).toMatchObject({
    purposes: expect.arrayContaining([
      expect.objectContaining({ key: 'profile_photo', parentGiven: true }),
      expect.objectContaining({ key: 'social_sharing', parentGiven: true }),
    ]),
  });
});

test('a professor who lost their second step is let back in by the principal, and sets up a new one (Kishan, 28 Dec 2026)', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  await staff(page, request, String(baseURL), 'principal');
  const theirs = await browser.newContext({ baseURL: String(baseURL) });
  try {
    const professor = await staff(await theirs.newPage(), request, String(baseURL), 'professor');
    await page.goto('/people');
    await page.getByLabel('Search by name, email or URN').fill(professor.email);
    // The list as it was goes first: one person is left when the search has answered.
    const found = page.getByRole('main').getByRole('button', { name: /Synthetic/ });
    await expect(found).toHaveCount(1);
    await found.click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Reset their second step' }).click();
    await expect(sheet.getByText(/^Reset\. They set up a new second step/)).toBeVisible();
    await expectAccessible(page);

    // A new phone, with nothing of the old one: the same password, then a new second step.
    const fresh = await browser.newContext({ baseURL: String(baseURL) });
    try {
      const phone = await fresh.newPage();
      await addVirtualAuthenticator(phone);
      await signIn(phone, professor);
      await phone.getByRole('button', { name: 'Add a passkey' }).click();
      await expect(phone.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
    } finally {
      await fresh.close();
    }
  } finally {
    await theirs.close();
  }
});
