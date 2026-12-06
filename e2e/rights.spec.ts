// Rights requests in the browser (PRIVACY.md section 6): a student asks to see their data on the
// privacy screen; the principal finds it on the requests screen, handles it and answers; the student
// sees the answer. The principal also raises one for a student, as for a parent. (Warnings at 60 and
// 80 days, the year's keeping and the audit are proved in apps/api/test/rights.int.test.ts.)
import {
  expect,
  test,
  expectAccessible,
  makePerson,
  openFromNav,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a student asks to see their data; the principal answers; the student reads the answer', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await (await browser.newContext()).newPage();
  await staff(boss, principal);
  await api(boss, 'PATCH', `/api/people/${student.id}`, { name: `Rights ${t}` });

  // The student raises it on the privacy screen.
  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await pupil.goto('/privacy');
  await pupil.getByLabel('What do you want?').selectOption({ label: 'See my data' });
  await pupil.getByLabel('Details').fill('Please send me a copy of what you keep about me.');
  await pupil.getByRole('button', { name: 'Send the request' }).click();
  await expect(pupil.getByText(/Sent. Your college answers by/)).toBeVisible();
  await expect(pupil.getByText('See my data · Waiting')).toBeVisible();
  await expectAccessible(pupil);

  // The principal answers it.
  await openFromNav(boss, 'Rights requests');
  await boss.getByRole('button', { name: new RegExp(`Rights ${t} · See my data`) }).click();
  const sheet = boss.getByRole('dialog');
  await expect(sheet.getByText('Please send me a copy of what you keep about me.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Start handling it' }).click();
  await expect(sheet.getByText('Marked as being handled. The person is told.')).toBeVisible();
  await sheet.getByLabel('What was done, or why not').fill('Sent you the copy by email today.');
  await sheet.getByRole('button', { name: 'Mark answered' }).click();
  await expect(sheet.getByText('Done. The person is told.')).toBeVisible();
  await expectAccessible(boss);
  await boss.keyboard.press('Escape');

  // For a parent: the principal raises one on the student's behalf.
  await boss.getByRole('button', { name: 'Raise for someone' }).click();
  const raise = boss.getByRole('dialog');
  await raise.getByLabel('Find the person by name, email or URN').fill(`Rights ${t}`);
  await raise
    .getByLabel('Person', { exact: true })
    .selectOption({ label: `Rights ${t} · ${student.email}` });
  await raise.getByLabel('What do you want?').selectOption({ label: 'Correct my data' });
  await raise.getByLabel('Details').fill('The parent says the date of birth is wrong.');
  await raise.getByRole('button', { name: 'Send the request' }).click();
  await expect(raise.getByText(/Sent. Your college answers by/)).toBeVisible();

  // The student reads the answer, and sees the one raised for them.
  await pupil.reload();
  await expect(pupil.getByText('See my data · Answered')).toBeVisible();
  await expect(pupil.getByText('Sent you the copy by email today.')).toBeVisible();
  await expect(pupil.getByText('Correct my data · Waiting')).toBeVisible();
});

test('the principal answers an access request with a bundle; the student downloads it', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await (await browser.newContext()).newPage();
  // A passkey sign-in just now: the fresh check a data export needs.
  await staff(boss, principal);
  await api(boss, 'PATCH', `/api/people/${student.id}`, { name: `Bundle ${t}` });

  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await pupil.goto('/privacy');
  await pupil.getByLabel('Details').fill('Please send me a copy of my data.');
  await pupil.getByRole('button', { name: 'Send the request' }).click();
  await expect(pupil.getByText('See my data · Waiting')).toBeVisible();

  await boss.goto('/rights');
  await boss.getByRole('button', { name: new RegExp(`Bundle ${t} · See my data`) }).click();
  const sheet = boss.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Make the data bundle' }).click();
  // The worker makes it; the sheet looks again until it is ready.
  await expect(sheet.getByText(/The data bundle is ready until/)).toBeVisible({ timeout: 30_000 });
  // The principal can download it too: their passkey sign-in is the fresh check it needs.
  const [saved] = await Promise.all([
    boss.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Download it' }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe('praxis-data.zip');
  await expectAccessible(boss);

  await pupil.reload();
  const link = pupil.getByRole('link', { name: /Download your data \(until/ });
  await expect(link).toBeVisible();
  const [download] = await Promise.all([pupil.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe('praxis-my-data.zip');
  await expectAccessible(pupil);
});

test('the next person at a shared computer never sees the last one’s screens, even for a moment (ASVS V14.3.1)', async ({
  page,
  request,
  baseURL,
}) => {
  const [first, second] = await Promise.all([
    makePerson(request, String(baseURL), 'student'),
    makePerson(request, String(baseURL), 'student'),
  ]);
  await signIn(page, first);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.goto('/privacy');
  await page.getByLabel('What do you want?').selectOption({ label: 'See my data' });
  await page.getByLabel('Details').fill('Please send me a copy of what you keep about me.');
  await page.getByRole('button', { name: 'Send the request' }).click();
  await expect(page.getByText('See my data · Waiting')).toBeVisible();

  // Same tab, no reload: the first signs out, the second signs in.
  await page.getByRole('link', { name: 'Today' }).first().click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(second.email);
  await page.getByLabel('Password', { exact: true }).fill(second.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  // The server is slow to answer the second person's own list: nothing of the first shows meanwhile.
  await page.route('**/api/rights*', () => undefined);
  await openFromNav(page, 'Privacy');
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByText('See my data · Waiting')).toHaveCount(0);
});
