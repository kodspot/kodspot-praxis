// Journey J6 in the browser (PLAN.md Phase 8 QA script): a professor opens attendance and the code
// changes on their screen; a student sets up their phone and marks themselves present with the code's
// six digits; the professor's roster updates live; a code from 15 seconds ago is refused; a closed
// window refuses; the professor corrects an entry by hand and reads its history. (The camera path
// reads the same code; browsers under test have no camera, so the typed digits stand in.)
import {
  expect,
  test,
  addVirtualAuthenticator,
  expectAccessible,
  idOf,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  awayFromNow,
  todayInCollege as today,
  choose,
} from './support.ts';

test('a class is marked present with the rotating code, live, and corrected by hand', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, professor, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'professor'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await newPage();
  await staff(boss, principal);
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `T-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Attendance ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  const sessionId = idOf(
    await api(boss, 'POST', '/api/sessions', {
      kind: 'outside_activity',
      batchId,
      scheduledOn: today(),
      // Opened by hand here: attendance opening by itself is the lab screen's test.
      startTime: awayFromNow(),
      dishIds: [],
    }),
  );

  // The professor opens attendance; the code changes every 5 seconds.
  const teacher = await newPage();
  await staff(teacher, professor);
  await teacher.goto(`/sessions/${sessionId}/attendance`);
  await expect(teacher.getByRole('status').filter({ hasText: '0 of 1 present' })).toBeVisible();
  await teacher.getByRole('button', { name: 'Open attendance' }).click();
  const digits = teacher.getByTestId('typed-code');
  await expect(digits).toHaveText(/^\d{6}$/);
  await expectAccessible(teacher);
  const stale = await digits.textContent();

  // The student sets up their phone.
  const pupil = await newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await pupil.getByRole('link', { name: 'Attendance' }).first().click();
  await pupil.getByRole('button', { name: 'Set up this phone' }).click();
  await expect(pupil.getByRole('button', { name: 'Scan the code' })).toBeVisible();
  await expectAccessible(pupil);

  // A photo of the code, used 15 seconds later: refused.
  await pupil.waitForTimeout(15_000);
  const typed = pupil.getByLabel('Or type the six digits under the code');
  await typed.fill(stale ?? '');
  await pupil.getByRole('button', { name: 'Mark me present' }).click();
  await expect(pupil.getByText(/This code has expired/)).toBeVisible();

  // The code on the screen now: marked present, and the roster shows it live.
  await typed.fill((await digits.textContent()) ?? '');
  await pupil.getByRole('button', { name: 'Mark me present' }).click();
  await expect(pupil.getByText(/You are marked present at/)).toBeVisible();
  await expect(teacher.getByRole('status').filter({ hasText: '1 of 1 present' })).toBeVisible({
    timeout: 10_000,
  });

  // Closed: the next code is refused.
  const last = (await digits.textContent()) ?? '';
  await teacher.getByRole('button', { name: 'Close attendance' }).click();
  await expect(teacher.getByText('Attendance is closed.')).toBeVisible();
  await typed.fill(last);
  await pupil.getByRole('button', { name: 'Mark me present' }).click();
  await expect(pupil.getByText(/This code has expired/)).toBeVisible();

  // A correction by hand, with a reason, in the entry's history.
  await teacher.getByRole('button', { name: 'Change' }).click();
  const sheet = teacher.getByRole('dialog');
  await choose(sheet.getByLabel('Attendance'), 'late');
  await sheet.getByLabel('Reason').fill('Came in after the code closed');
  await sheet.getByRole('button', { name: 'Save' }).click();
  // In the roster, not in the closing sheet, whose list still shows the choice.
  await expect(teacher.getByRole('main').getByText('Late', { exact: true })).toBeVisible();
  // The phone was set up today: marked for the professor to weigh (audit A31).
  await teacher.reload();
  await expect(teacher.getByText(/^New device since /)).toBeVisible();
  await teacher.getByRole('button', { name: 'History' }).click();
  await expect(teacher.getByRole('dialog')).toContainText('Came in after the code closed');
  await teacher.keyboard.press('Escape');

  // The student's phone is lost: the professor releases it, and the student can set up another.
  await teacher.getByRole('button', { name: 'Release phone' }).click();
  const release = teacher.getByRole('dialog');
  await release.getByLabel('Reason').fill('Phone lost in the kitchen');
  await release.getByRole('button', { name: 'Release phone' }).click();
  await expect(release.getByRole('status')).toHaveText(/Released/);
  await pupil.reload();
  await expect(pupil.getByRole('button', { name: 'Set up this phone' })).toBeVisible();
});

test('adding a passkey is not the fingerprint or face check at a scan; signing in with it is (audit A31)', async ({
  page,
  request,
  baseURL,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'The virtual authenticator is a Chromium DevTools feature');
  await addVirtualAuthenticator(page);
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.goto('/security');
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(
    page.getByRole('region', { name: 'Your passkeys' }).getByRole('button', { name: 'Remove' }),
  ).toHaveCount(1);
  await page.getByRole('link', { name: 'Attendance' }).first().click();
  await page.getByRole('button', { name: 'Set up this phone' }).click();
  // Just added, still not confirmed: the passkey must be used.
  const use = page.getByRole('button', { name: 'Use fingerprint or face' });
  await expect(use).toBeVisible();
  await use.click();
  await expect(page.getByText('Confirmed: it is you.')).toBeVisible();
});
