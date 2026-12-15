// A new attendance phone (Kishan, 15 Dec 2026): the student asks from it, the principal hears of it
// in the inbox, approves it on Phone requests, and the new phone scans.
import {
  expect,
  test,
  expectAccessible,
  makePerson,
  signIn,
  staffWithPasskey as staff,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a student asks to use a new phone; the principal approves it from the inbox', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);

  // The first phone is set up.
  const oldPhone = await newPage();
  await signIn(oldPhone, student);
  await expect(oldPhone.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await oldPhone.goto('/attendance');
  await oldPhone.getByRole('button', { name: 'Set up this phone' }).click();
  await expect(oldPhone.getByRole('button', { name: 'Scan the code' })).toBeVisible();

  // A new phone (its own browser, its own key) asks to be used instead.
  const newPhone = await newPage();
  await signIn(newPhone, student);
  await expect(newPhone.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await newPhone.goto('/attendance');
  await expect(
    newPhone.getByRole('heading', { name: 'This is not your attendance phone' }),
  ).toBeVisible();
  await newPhone.getByRole('button', { name: 'Ask to use this phone' }).click();
  await expect(newPhone.getByRole('heading', { name: 'Asked to use this phone' })).toBeVisible();
  await expectAccessible(newPhone);

  // The principal finds it in the inbox, opens it and approves.
  const boss = await newPage();
  await staff(boss, principal);
  await boss.goto('/inbox');
  await boss.getByText('A student asks to change their attendance phone').first().click();
  await expect(boss.getByRole('heading', { name: 'Phone requests' })).toBeVisible();
  const card = boss.getByRole('listitem').filter({ hasText: 'Synthetic Tester' }).first();
  await expectAccessible(boss);
  await card.getByRole('button', { name: 'Approve the new phone' }).click();
  await expect(boss.getByText(/Approved: .* can scan from the new phone now/)).toBeVisible();

  // The new phone scans; the old one no longer can.
  await newPhone.reload();
  await expect(newPhone.getByRole('button', { name: 'Scan the code' })).toBeVisible();
  await oldPhone.reload();
  await expect(
    oldPhone.getByRole('heading', { name: 'This is not your attendance phone' }),
  ).toBeVisible();
});
