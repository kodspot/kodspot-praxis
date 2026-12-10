// Appearance (Kishan, 10 Dec 2026): a person chooses a look for their own device; it changes every
// screen at once, stays after a reload, can follow the phone's light or dark setting, and every
// theme passes the accessibility check in light and dark.
import { THEMES } from '../apps/web/src/themes.ts';
import { settled } from './screens.ts';
import { expect, test, expectAccessible, makePerson, signIn } from './support.ts';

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

  await page.goto('/appearance');
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible();
  await page.getByRole('button', { name: /^Liquid/ }).click();
  await expect(page.getByRole('button', { name: /^Liquid/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('radio', { name: 'Dark' }).click();
  expect(await root(page)).toMatchObject({ direction: 'liquid', mode: 'dark' });

  // Every screen, and after a reload.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  expect(await root(page)).toMatchObject({ direction: 'liquid', mode: 'dark' });

  // The phone's own setting, as it changes.
  await page.goto('/appearance');
  await page.getByRole('radio', { name: 'Same as my phone' }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(async () => (await root(page)).mode).toBe('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => (await root(page)).mode).toBe('dark');

  // Back to the college's own look.
  await page.getByRole('button', { name: /^Mise/ }).click();
  await page.getByRole('radio', { name: 'Light' }).click();
  expect(await root(page)).toMatchObject({ direction: 'mise', mode: 'light' });
});

test('every theme, light and dark, passes the accessibility check on Today and Appearance', async ({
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
