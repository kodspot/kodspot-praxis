// Profiles (Kishan, 9 Dec 2026): the principal asks for a phone and a guardian's contact; a new
// student gives them before starting and changes them later from the account menu; the
// principal sees them on the person's sheet. In the second synthetic college, so the main one
// (which on dev holds the demo academy) never asks anyone for anything while this runs.
import { otherCollegeURL } from '../playwright.config.ts';
import {
  expect,
  expectAccessible,
  makePerson,
  pageApi,
  signIn,
  staffWithPasskey,
  test,
} from './support.ts';

test.use({ baseURL: otherCollegeURL });
test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a college asks for a phone and a guardian; a student gives them first, then edits them', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staffWithPasskey(page, principal);
  const student = await makePerson(request, String(baseURL), 'student');
  const phone = await (await browser.newContext({ baseURL: String(baseURL) })).newPage();
  try {
    await page.goto('/settings');
    const card = page.getByRole('heading', { name: 'Profiles', exact: true }).locator('..');
    await card.getByLabel('Phone number').selectOption('required');
    await card.getByLabel('Parent or guardian’s contact (students)').selectOption('required');
    await card.getByRole('button', { name: 'Save' }).click();
    await expect(card.getByText('Saved.')).toBeVisible();
    await expectAccessible(page);
    // Staff are never stopped: the principal carries on.
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    await signIn(phone, student);
    await expect(phone.getByRole('heading', { name: 'Complete your profile' })).toBeVisible();
    await expectAccessible(phone);
    // Privacy and rights stay open from here: someone who cannot give something can still ask.
    await phone.getByRole('link', { name: 'Your privacy and rights' }).click();
    await expect(phone.getByRole('heading', { name: 'Privacy', exact: true })).toBeVisible();
    await phone.goBack();
    await expect(phone.getByRole('heading', { name: 'Complete your profile' })).toBeVisible();
    // Nothing given: each required field says so.
    await phone.getByRole('button', { name: 'Continue' }).click();
    await expect(phone.getByText('Required by your college.').first()).toBeVisible();
    await phone.getByLabel('Phone number', { exact: true }).fill('+91 98765 43210');
    await phone.getByLabel('Their name').fill('Sunita Synthetic');
    await phone.getByLabel('They are your').selectOption('mother');
    await phone.getByLabel('Their phone number').fill('98765 00000');
    await phone.getByRole('button', { name: 'Continue' }).click();
    await expect(phone.getByRole('heading', { name: /Good to see you/ })).toBeVisible();

    // Later, from the account menu: the profile as kept, and a change.
    for (const button of await phone.getByRole('button', { name: /^Your account/ }).all()) {
      if (await button.isVisible()) {
        await button.click();
        break;
      }
    }
    await phone.getByRole('dialog').getByRole('link', { name: 'Profile' }).click();
    await expect(phone.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible();
    await expect(phone.getByLabel('Phone number', { exact: true })).toHaveValue('+919876543210');
    await phone.getByLabel('Blood group').selectOption('O+');
    await phone.getByRole('button', { name: 'Save' }).click();
    await expect(phone.getByText('Saved.')).toBeVisible();
    await expectAccessible(phone);

    // The principal sees it on the student's sheet.
    await page.goto('/people');
    await page.getByLabel('Search by name, email or URN').fill(student.email);
    await page.getByRole('button', { name: student.email }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('+919876543210')).toBeVisible();
    await expect(sheet.getByText('Sunita Synthetic · Mother · 9876500000')).toBeVisible();
    await expect(sheet.getByText('O+', { exact: true })).toBeVisible();
  } finally {
    await phone.context().close();
    // Back to the defaults, whatever happened above.
    await pageApi(page, 'PUT', '/api/settings/profiles', {
      gender: 'optional',
      phone: 'optional',
      guardian: 'optional',
      bloodGroup: 'optional',
    });
  }
});
