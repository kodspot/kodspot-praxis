// Finding your way (Kishan's dev check, 7 Dec 2026): every page has a way back, the account menu
// holds signing out, and the layout follows the window when it is resized, as in DevTools.
import {
  expect,
  idOf,
  makePerson,
  openFromNav,
  pageApi as api,
  signIn,
  staffWithPasskey,
  tag,
  test,
  totp,
  openAccount,
} from './support.ts';

test('the account menu shows who is signed in, opens account security and signs out', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staffWithPasskey(page, principal);

  await openAccount(page);
  const menu = page.getByRole('dialog');
  await expect(menu.getByText(principal.email)).toBeVisible();
  await menu.getByRole('link', { name: 'Security' }).click();
  // Inside the app: its navigation is there, so the way back is too.
  await expect(page.getByRole('heading', { name: 'Secure your account' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
  // Staff's first page is the Dashboard; a student's stays Today (16 Dec 2026).
  await openFromNav(page, 'Dashboard');
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Latest from the kitchens' })).toBeVisible();

  await openAccount(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('a page below a module has a way back, and the browser back button works', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staffWithPasskey(page, principal);

  await openFromNav(page, 'People');
  await page.getByRole('button', { name: 'Import and export' }).click();
  await expect(page.getByRole('heading', { name: 'Import and export' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to People' }).click();
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();

  await page.goto('/audit');
  await page.getByRole('button', { name: 'Back to Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();

  await page.goto('/dev/ui');
  await page.getByRole('button', { name: 'Back to the app' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();

  await openFromNav(page, 'People');
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
});

test('the layout follows the window as it is resized, and lists stay inside it', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  await makePerson(request, String(baseURL), 'student');
  await page.setViewportSize({ width: 1280, height: 800 });
  await staffWithPasskey(page, principal);
  await page.goto('/people');
  const rail = page.locator('aside').getByRole('navigation', { name: 'Main' });
  const tabs = page.getByRole('navigation', { name: 'Main' }).last();
  await expect(rail).toBeVisible();

  // Narrowed without reloading, as when DevTools switches to a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rail).toBeHidden();
  await expect(tabs).toBeVisible();
  // Each row's content, status badge included, stays inside its row, not cut off by the card.
  const first = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('checkbox') })
    .first();
  await expect(first).toBeVisible();
  const rows = page.getByRole('listitem').filter({ has: page.getByRole('checkbox') });
  for (let i = 0; i < Math.min(await rows.count(), 5); i++) {
    const edge = await rows.nth(i).boundingBox();
    const content = await rows.nth(i).getByRole('button').boundingBox();
    if (!edge || !content) throw new Error('A person row is not on screen');
    expect(content.x + content.width).toBeLessThanOrEqual(edge.x + edge.width + 0.5);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(rail).toBeVisible();
});

test('with the browser set to large text, every page still fits a phone screen (Kishan, 7 Dec 2026)', async ({
  page,
  request,
  baseURL,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only a phone browser widens the page to fit what overflows');
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staffWithPasskey(page, principal);
  const width = page.viewportSize()?.width;
  for (const path of ['/', '/people', '/catalogue', '/academic', '/settings', '/security']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    for (const size of [20, 24]) {
      // Chrome's Settings > Appearance > Font size "Large" and "Very large": rem follows it.
      await page.evaluate(
        (px) => document.documentElement.style.setProperty('font-size', `${px}px`, 'important'),
        size,
      );
      // A phone browser widens the whole page to the widest box, which cuts off its right side.
      await expect
        .poll(() => page.evaluate(() => window.innerWidth), { message: `${path} at ${size}px` })
        .toBe(width);
    }
  }
});

test('the tab bar stays on screen in browsers whose layout box holds fixed bars (Chrome 113, Safari 16; Kishan, 9 Dec 2026)', async ({
  page,
  request,
  baseURL,
  isMobile,
}) => {
  test.skip(!isMobile, 'The tab bar is the phone layout');
  const principal = await makePerson(request, String(baseURL), 'principal');
  await page.setViewportSize({ width: 412, height: 600 });
  await staffWithPasskey(page, principal);
  // Older browsers give the container-query box layout containment, which makes it the frame of
  // anything fixed inside it: a fixed bar then sits at the end of a long page, off screen.
  // Every container-query box, as those browsers do; the simulation must find at least one, or
  // the test would pass without simulating anything.
  const contained = await page.evaluate(() => {
    const boxes = document.querySelectorAll<HTMLElement>('[class~="@container"]');
    for (const box of boxes) box.style.setProperty('contain', 'layout');
    return boxes.length;
  });
  expect(contained).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  const tabs = page.getByRole('navigation', { name: 'Main' }).last();
  await expect(tabs).toBeVisible();
  await expect
    .poll(async () => {
      const box = await tabs.boundingBox();
      return box ? Math.round(box.y + box.height) : -1;
    })
    .toBeLessThanOrEqual(600);
  // At the bottom of the screen, not anywhere above it.
  const box = await tabs.boundingBox();
  expect(box ? box.y + box.height : 0).toBeGreaterThan(500);
});

test('the academic screen shows semesters and dates as people read them (Kishan, 9 Dec 2026)', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staffWithPasskey(page, principal);
  const t = tag();
  const programmeId = idOf(
    await api(page, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `P-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(page, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Batch ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(page, 'POST', '/api/academic/terms', {
    batchId,
    semesterNo: 1,
    startsOn: '2026-08-01',
    endsOn: '2026-12-31',
  });
  await api(page, 'POST', '/api/academic/subjects', {
    programmeId,
    semesterNo: 1,
    code: `S-${t}`,
    name: `Food production ${t}`,
  });
  await page.goto('/academic');
  // In this test's own batch: the shared college keeps the batches of earlier runs.
  await expect(
    page
      .getByRole('listitem')
      .filter({ hasText: `Batch ${t}` })
      .getByText('Semester 1: 01-Aug-2026 – 31-Dec-2026'),
  ).toBeVisible();
  await expect(page.getByText(`S-${t} Food production ${t} · Semester 1`)).toBeVisible();
  // No date left in the server's form anywhere on the screen.
  expect(await page.getByRole('main').innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}/);
});

// A chef has no batches and reviews nothing: their home does not speak of them (dev check, 24 Dec 2026).
test("a chef's home does not speak of batches and reviews", async ({ page, request, baseURL }) => {
  const chef = await makePerson(request, String(baseURL), 'chef');
  await staffWithPasskey(page, chef);
  await expect(page.getByText('What is yours to do shows here and in your inbox.')).toBeVisible();
  await expect(page.getByText(/labs for your batches/)).toHaveCount(0);
});

test("a professor's home speaks to the chef, not to a student (review, 9 Dec 2026)", async ({
  page,
  request,
  baseURL,
}) => {
  const professor = await makePerson(request, String(baseURL), 'professor');
  await staffWithPasskey(page, professor);
  await expect(
    page.getByText('Today’s labs for your batches, and the records waiting for your review.'),
  ).toBeVisible();
  await expect(page.getByText(/Your lab journal lives here/)).toHaveCount(0);
});

test('a staff member sets up an authenticator app from Security, and Done brings them back (Kishan, 9 Dec 2026)', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await staffWithPasskey(page, principal);
  await page.goto('/security');
  // Exact: the page's intro sentence also mentions an authenticator app.
  await page.getByText('Use an authenticator app', { exact: true }).click();
  await page.getByLabel('Your password').fill(principal.password);
  await page.getByRole('button', { name: 'Show the code to scan' }).click();
  const key =
    (await page
      .locator('code')
      .filter({ hasText: /^[A-Z2-7]{16,}$/ })
      .textContent()) ?? '';
  // On the same phone a QR code cannot be scanned: a link opens the app with the key, and the key
  // can be copied (Kishan, 9 Dec 2026).
  const href =
    (await page.getByRole('link', { name: 'Open in authenticator app' }).getAttribute('href')) ??
    '';
  expect(href.startsWith('otpauth://totp/')).toBe(true);
  expect(new URL(href).searchParams.get('secret')).toBe(key);
  await page.getByRole('button', { name: 'Copy key' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key);
  await page.getByRole('textbox').first().click();
  await page.keyboard.type(totp(key));
  await expect(page.getByRole('heading', { name: 'Save your backup codes' })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  // Back to the page, which now says the app is set up instead of offering it again.
  await expect(page.getByRole('heading', { name: 'Save your backup codes' })).toBeHidden();
  await expect(page.getByText('Authenticator app is set up.')).toBeVisible();
  await expect(page.getByText('Use an authenticator app', { exact: true })).toHaveCount(0);
});

test('a long sheet keeps its title and close button in view while its form scrolls (Kishan, 9 Dec 2026)', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  // Short enough that the form must scroll inside the sheet.
  await page.setViewportSize({ width: 412, height: 480 });
  await staffWithPasskey(page, principal);
  await page.goto('/catalogue');
  await page.getByRole('button', { name: 'Add a dish' }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeVisible();
  // Scroll whatever scrolls inside the sheet to its end, as a thumb would.
  await sheet.evaluate((root) => {
    for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
      if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    }
  });
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeInViewport();
});

test('a student is offered no staff action on a page they may not use (acceptance, 14 Dec 2026)', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  // Signed in for sure (the cookie lands after the call returns) before going by address.
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.goto('/audit');
  await expect(page.getByText('Only the principal reads the audit log.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to Settings' })).toHaveCount(0);
  await page.goto('/announcements');
  await expect(page.getByRole('heading', { name: 'Announcements', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New announcement' })).toHaveCount(0);
});
