// Journey J1.10 in the browser: a forgotten password. A student asks for a link on the sign-in page;
// the email (caught by Mailpit) opens the reset page; the new password works, the link works once,
// and an email tells them the password changed. A staff member who adds a passkey is told too.
// (Hashed tokens, the hourly cap and unknown addresses are proved in apps/api/test/auth.int.test.ts.)
import { expect, test } from '@playwright/test';
import { expectAccessible, mailMatching, makePerson, signIn, staffWithPasskey } from './support.ts';

test('a student resets a forgotten password from the emailed link', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await page.goto('/');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await page.getByLabel('Email').fill(student.email);
  await page.getByRole('button', { name: 'Send the link' }).click();
  await expect(page.getByRole('status')).toContainText(student.email);
  await expectAccessible(page);

  const link = await mailMatching(request, student.email, /https?:\/\/\S+\/reset#[\w-]+/);
  await page.goto(link);
  // Read, then wiped from the address bar.
  await expect(page).toHaveURL(/\/reset$/);
  const newPassword = `${student.password}-new`;
  await page.getByLabel('New password', { exact: true }).fill(newPassword);
  await page.getByLabel('New password again').fill(newPassword);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('heading', { name: 'Password saved' })).toBeVisible();
  await expectAccessible(page);

  // Once only. (From another page: from /reset itself, only the fragment would change.)
  await page.goto('/');
  await page.goto(link);
  await page.getByLabel('New password', { exact: true }).fill(`${newPassword}-again`);
  await page.getByLabel('New password again').fill(`${newPassword}-again`);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText(/This link has expired or was already used/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ask for a new link' })).toBeVisible();

  await signIn(page, student);
  await expect(page.getByText('That email and password do not match.')).toBeVisible();
  await signIn(page, { ...student, password: newPassword });
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await mailMatching(request, student.email, /The password for your account .* was changed/);
});

test('a staff member who adds a passkey is told by email', async ({
  page,
  request,
  baseURL,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'A virtual passkey needs Chromium');
  const professor = await makePerson(request, String(baseURL), 'professor');
  await staffWithPasskey(page, professor);
  await mailMatching(request, professor.email, /A passkey .* was added to your account/);
});
