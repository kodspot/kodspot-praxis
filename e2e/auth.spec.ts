// Phase 0A browser checks: sign-in, forced steps, passkeys, isolation by host, accessibility.
import { otherCollegeURL } from '../playwright.config.ts';
import {
  expect,
  test,
  addVirtualAuthenticator,
  expectAccessible,
  makePerson,
  signIn,
  choose,
} from './support.ts';

test('a student signs in, sees their home, and signs out', async ({ page, request, baseURL }) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test("signing out in one tab clears the app's other tabs at once, without a reload (audit A84)", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  // The other tab has finished loading: nothing it still asks for could learn of the sign-out.
  await other.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(other.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(other.getByRole('heading', { name: /Good to see you/ })).toHaveCount(0);
});

test('a wrong password says so without saying whether the account exists', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, { email: student.email, password: 'not-the-password' });
  await expect(page.getByRole('alert')).toHaveText('That email and password do not match.');
});

test('the first sign-in asks for a new password before anything else', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student', {
    mustChangePassword: true,
  });
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: 'Choose your password' })).toBeVisible();
  await page.getByLabel('Current password').fill(student.password);
  await page.getByLabel('New password', { exact: true }).fill('a calm kitchen at dawn 2026');
  await page.getByLabel('New password again').fill('a calm kitchen at dawn 2026');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
});

test('a professor must add a passkey first, then signs in with it', async ({
  page,
  request,
  baseURL,
  browserName,
  isMobile,
}) => {
  test.skip(browserName !== 'chromium', 'The virtual authenticator is a Chromium DevTools feature');
  await addVirtualAuthenticator(page);
  const professor = await makePerson(request, String(baseURL), 'professor');
  await signIn(page, professor);
  await expect(page.getByRole('heading', { name: 'Secure your account' })).toBeVisible();
  const options = page.waitForRequest(/generate-register-options/);
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  // A phone asks for its own screen lock, not a security key over NFC; a laptop may still use a
  // phone or a key (Kishan, 9 Dec 2026).
  expect(new URL((await options).url()).searchParams.get('authenticatorAttachment')).toBe(
    isMobile ? 'platform' : null,
  );
  // Registering the first passkey needed fingerprint or face, so this session counts as checked.
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
});

test('a phone that will not add a passkey gives the link to copy into its browser (Kishan, 10 Dec 2026)', async ({
  page,
  request,
  baseURL,
  isMobile,
}) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // As when the installed app, or the phone's prompt, turns it down.
  await page.addInitScript(() => {
    navigator.credentials.create = () =>
      Promise.reject(new DOMException('Not allowed', 'NotAllowedError'));
  });
  const professor = await makePerson(request, String(baseURL), 'professor');
  await signIn(page, professor);
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByRole('alert')).toContainText('The passkey was not added.');
  await expect(page.getByRole('alert')).toContainText('Or use an authenticator app below.');
  // Only a phone needs another browser's address; on a laptop the page is in one already.
  const copy = page.getByRole('button', { name: 'Copy the link' });
  await expect(copy).toHaveCount(isMobile ? 1 : 0);
  if (!isMobile) return;
  await expect(page.getByText(new URL(page.url()).origin, { exact: true })).toBeVisible();
  await expectAccessible(page);
  await copy.click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const address = new URL(page.url()).origin;
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  // Going on with the authenticator app instead, it is gone, whatever that says.
  await page.getByText('Use an authenticator app', { exact: true }).click();
  await page.getByLabel('Your password').fill('not-the-password-9');
  await page.getByRole('button', { name: 'Show the code to scan' }).click();
  await expect(page.getByRole('alert')).toContainText('That password is not right.');
  await expect(page.getByText(address, { exact: true })).toHaveCount(0);
});

test("one college's session cookie does nothing at another college's host", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  // Browsers never send it there; prove the server refuses it even if it arrives.
  const other = new URL(otherCollegeURL);
  const cookies = await context.cookies();
  await context.addCookies(cookies.map((c) => ({ ...c, domain: other.hostname })));
  await page.goto(otherCollegeURL);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('a person sees where they are signed in and signs out everywhere else', async ({
  browser,
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  const otherDevice = await browser.newContext({ baseURL: String(baseURL) });
  const otherPage = await otherDevice.newPage();
  try {
    await signIn(otherPage, student);
    await expect(otherPage.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
    await signIn(page, student);
    await page.getByRole('button', { name: 'Account security' }).click();
    const list = page
      .getByRole('region', { name: 'Where you are signed in' })
      .getByRole('listitem');
    await expect(list).toHaveCount(2);
    await expect(page.getByText('This device')).toBeVisible();
    // One chosen session (ASVS V7.5.2); "Sign out everywhere else" is proved through the API.
    await list.getByRole('button', { name: /^Sign out / }).click();
    await expect(list).toHaveCount(1);
    await otherPage.reload();
    await expect(otherPage.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  } finally {
    await otherDevice.close();
  }
});

test('the sign-in page is accessible', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expectAccessible(page);
});

test('the accessibility check holds to WCAG 2.2 AA, target size included (review, 6 Dec 2026)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  // Two 16 px buttons side by side: too small to tap, and too close for the spacing exception.
  await page.evaluate(() => {
    const row = document.createElement('div');
    for (const name of ['Smaller', 'Smallest']) {
      const button = document.createElement('button');
      button.textContent = name;
      button.style.cssText =
        'width:16px;height:16px;padding:0;margin:0;overflow:hidden;font-size:4px';
      row.append(button);
    }
    document.querySelector('main')?.append(row);
  });
  await expect(expectAccessible(page)).rejects.toThrow(/target-size/);
});

test('the accessibility check waits for a button to finish fading back in (found 6 Dec 2026)', async ({
  page,
}) => {
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Sign in', exact: true });
  await button.evaluate((b) => b.setAttribute('disabled', ''));
  await expect(button).toHaveCSS('opacity', '0.5');
  // Slowed down, the fade back to full strength is surely under way when the check starts.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Animation.enable');
  await devtools.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
  await button.evaluate((b) => b.removeAttribute('disabled'));
  await expectAccessible(page);
});

for (const [direction, mode] of ['Mise', 'Pass', 'Glasshouse'].flatMap(
  (d) =>
    [
      [d, 'Light'],
      [d, 'Dark'],
    ] as const,
)) {
  test(`the ${direction} direction is accessible on every sample screen, ${mode.toLowerCase()}`, async ({
    page,
  }) => {
    await page.goto('/dev/ui');
    await choose(page.getByLabel('Theme'), { label: direction });
    await page.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: mode }).click();
    for (const screen of [
      'Student home',
      'Record editor',
      'Attendance',
      'Professor review',
      'States',
      'Components',
    ]) {
      await page
        .getByRole('navigation', { name: 'Screens' })
        .getByRole('button', { name: screen })
        .click();
      await expectAccessible(page);
    }
  });
}

test('a student adds a passkey, sees it listed, and removes it', async ({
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
  const passkeys = page.getByRole('region', { name: 'Your passkeys' });
  await expect(passkeys.getByText('No passkey yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(passkeys.getByRole('button', { name: 'Remove' })).toHaveCount(1);
  await passkeys.getByRole('button', { name: 'Remove' }).click();
  await expect(passkeys.getByText('No passkey yet.')).toBeVisible();
});

test('a passkey check replaces the session it was made from: one session, not two (ASVS V7.2.4)', async ({
  page,
  request,
  baseURL,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'The virtual authenticator is a Chromium DevTools feature');
  await addVirtualAuthenticator(page);
  const professor = await makePerson(request, String(baseURL), 'professor');
  await signIn(page, professor);
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  // Password first, then the check with the passkey: that opens a new session.
  await signIn(page, professor);
  await expect(page.getByRole('heading', { name: 'Confirm it is you' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm with passkey' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.goto('/security');
  const sessions = page
    .getByRole('region', { name: 'Where you are signed in' })
    .getByRole('listitem');
  await expect(sessions).toHaveCount(1);
});
