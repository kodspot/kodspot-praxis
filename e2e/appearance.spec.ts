// Appearance (Kishan, 10 Dec 2026): a person chooses a look for their own device; it changes every
// screen at once, stays after a reload, can follow the phone's light or dark setting, and every
// theme passes the accessibility check in light and dark.
import { THEMES } from '../apps/web/src/themes.ts';
import { settled } from './screens.ts';
import { expect, test, expectAccessible, makePerson, openAccount, signIn } from './support.ts';

const root = (page: import('@playwright/test').Page) =>
  page.evaluate(() => ({
    direction: document.documentElement.dataset.direction,
    mode: document.documentElement.dataset.mode,
  }));

test('a student chooses a theme and light or dark for this device, and it stays', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  expect(await root(page)).toMatchObject({ direction: 'mise', mode: 'light' });

  await openAccount(page);
  await page.getByRole('dialog').getByRole('link', { name: 'Appearance' }).click();
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible();
  // The radios themselves are for screen readers and keys: a person taps the card or its label.
  const radio = (name: string) => page.getByRole('radio', { name, exact: true });
  const tap = async (name: string) => {
    await page.getByText(name, { exact: true }).click();
    await expect(radio(name)).toBeChecked();
  };
  await tap('Liquid');
  await tap('Dark');
  expect(await root(page)).toMatchObject({ direction: 'liquid', mode: 'dark' });

  // Every screen, and after a reload.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  expect(await root(page)).toMatchObject({ direction: 'liquid', mode: 'dark' });

  // The phone's own setting, as it changes.
  await page.goto('/appearance');
  await tap('Same as this device');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(async () => (await root(page)).mode).toBe('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => (await root(page)).mode).toBe('dark');
  // The sample cards with it.
  await expect(page.locator('main [data-direction="nordic"]')).toHaveAttribute('data-mode', 'dark');

  // The arrow keys move between themes, as in any radio group.
  await radio('Liquid').focus();
  await page.keyboard.press('ArrowDown');
  await expect(radio('Expressive')).toBeChecked();
  expect(await root(page)).toMatchObject({ direction: 'expressive' });

  // Back to the college's own look.
  await tap('Mise');
  await tap('Light');
  expect(await root(page)).toMatchObject({ direction: 'mise', mode: 'light' });
});

test('a tap while a screen is still arriving in a lively theme is not lost', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  const today = page.getByRole('heading', { name: /Good to see you/ });
  await expect(today).toBeVisible();
  await page.evaluate(() => localStorage.setItem('praxis.direction', 'expressive'));
  await page.goto('/');
  await expect(today).toBeVisible();
  const bar = page.getByRole('navigation', { name: 'Main' });
  const records = await bar.getByRole('link', { name: 'My records', exact: true }).boundingBox();
  if (!records) throw new Error('no My records link');
  // Ten times slower, so the second tap surely falls inside the movement.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Animation.enable');
  await devtools.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
  await bar.getByRole('link', { name: 'Inbox', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  // Whether the screen was still arriving, noted as the tap comes down.
  await page.evaluate(() => {
    addEventListener(
      'pointerdown',
      () => {
        document.body.dataset.tappedWhileArriving = String(
          document
            .getAnimations()
            .some((a) => a instanceof CSSAnimation && a.animationName === 'screen-rise'),
        );
      },
      { capture: true, once: true },
    );
  });
  await page.mouse.click(records.x + records.width / 2, records.y + records.height / 2);
  await expect(page).toHaveURL(/\/records$/);
  await expect(page.locator('body')).toHaveAttribute('data-tapped-while-arriving', 'true');
});

test('every theme, light and dark, passes the accessibility check on Today; its card on Appearance', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  for (const mode of ['light', 'dark'] as const) {
    for (const theme of THEMES) {
      await page.evaluate(
        ({ key, chosen }) => {
          localStorage.setItem('praxis.direction', key);
          localStorage.setItem('praxis.mode', chosen);
        },
        { key: theme.key, chosen: mode },
      );
      await page.goto('/');
      await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
      expect(await root(page), theme.key).toMatchObject({ direction: theme.key, mode });
      // Drawn, nothing still loading, before axe measures what it sees.
      await settled(page);
      await test.step(`${theme.key} in ${mode}`, () => expectAccessible(page));
    }
    // The theme cards themselves, each drawn in its own theme.
    await page.goto('/appearance');
    await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible();
    await settled(page);
    await test.step(`the theme cards in ${mode}`, () => expectAccessible(page));
  }
});

// Kishan, 13 Dec 2026: the principal's default look for the college, until a person chooses one.
test('the college’s look shows until a look is chosen on the device (Phase 15h)', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  // The college's choice, as the server would send it (the shared test college keeps its own).
  // The college's choice, as the server would send it, added in the page itself to the start-up
  // answer (the shared test college keeps its own look, which other tests see at the same time).
  await page.addInitScript(() => {
    const real = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
      const response = await real(input, init);
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.endsWith('/api/bootstrap')) return response;
      const body: unknown = await response.clone().json();
      return new Response(JSON.stringify({ ...Object(body), defaultTheme: 'saffron' }), {
        status: response.status,
        headers: response.headers,
      });
    };
  });
  await signIn(page, student);
  await expect(page.locator('html')).toHaveAttribute('data-direction', 'saffron');
  // Kept for the next visit, before the server answers.
  expect(await page.evaluate(() => localStorage.getItem('praxis.collegeDirection'))).toBe(
    'saffron',
  );
  // Choosing only light or dark keeps the college's look (review, 15 Dec 2026). The session cookie
  // arrives a moment after the home screen; a page load before it would be signed out.
  await expect
    .poll(async () =>
      (await page.context().cookies()).some((c) => c.name.endsWith('session_token')),
    )
    .toBe(true);
  await page.goto('/appearance');
  // A person taps the label; the radio itself is for screen readers and keys.
  await page.getByText('Dark', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-direction', 'saffron');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  // "mise" kept by a light or dark choice before this change is not a look of one's own either.
  await page.evaluate(() => localStorage.setItem('praxis.direction', 'mise'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-direction', 'saffron');
  // A look chosen on the device wins over the college's.
  await page.evaluate(() => localStorage.setItem('praxis.direction', 'nordic'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-direction', 'nordic');
});
