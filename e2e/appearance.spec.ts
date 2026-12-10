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
