// Journey J1 in the browser: the principal adds and imports people; an invite email (caught by
// Mailpit) lets a new student set their password; a professor cannot manage people.
import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { addVirtualAuthenticator, expectAccessible, makePerson, signIn } from './support.ts';

const MAILPIT = 'http://127.0.0.1:18025';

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
async function inviteLink(request: Parameters<typeof makePerson>[0], to: string): Promise<string> {
  let link = '';
  await expect
    .poll(
      async () => {
        const search = await request.get(
          `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
        );
        const found: { messages?: { ID: string }[] } = await search.json();
        const id = found.messages?.[0]?.ID;
        if (!id) return '';
        const message: { Text?: string } = await (
          await request.get(`${MAILPIT}/api/v1/message/${id}`)
        ).json();
        link = /https?:\/\/\S+\/welcome#[\w-]+/.exec(message.Text ?? '')?.[0] ?? '';
        return link;
      },
      { timeout: 30_000, message: 'the invite email reaches Mailpit' },
    )
    .not.toBe('');
  return link;
}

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
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet.getByText('The invite email is on its way')).toBeVisible();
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
  await expect(page.getByText('Bad email.')).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 person' }).click();
  await expect(page.getByText('1 added. Each gets an invite email.')).toBeVisible();
  await page.getByRole('button', { name: 'Check the rows' }).click();
  await expect(page.getByText('Already here')).toBeVisible();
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
