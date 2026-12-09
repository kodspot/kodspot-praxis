// Installing the app (Kishan, 9 Dec 2026): the sign-in page invites it, the app invites it again
// after signing in even when the first was put off, the account menu keeps it one tap away, and an
// iPhone gets Safari's steps.
import type { Page } from '@playwright/test';
import { expect, expectAccessible, makePerson, test } from './support.ts';

/** Chrome's install offer, as Chrome fires it once the app may be installed. */
async function offerInstall(page: Page) {
  await page.evaluate(() => {
    const offer = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(offer, {
      prompt: () => {
        Reflect.set(window, 'installPrompted', true);
        return Promise.resolve();
      },
    });
    window.dispatchEvent(offer);
  });
}

test('the sign-in page and the app invite installing, and the account menu keeps it at hand', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await offerInstall(page);
  const card = page.getByRole('region', { name: 'Install the app' });
  await expect(card).toBeVisible();
  await expectAccessible(page);
  await card.getByRole('button', { name: 'Not now' }).click();
  await expect(card).toBeHidden();
  // The focus goes to the page's heading, not to nowhere.
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeFocused();

  // Signed in without reloading: "Not now" on the sign-in page does not hide it in the app.
  await page.getByLabel('Email').fill(student.email);
  await page.getByLabel('Password', { exact: true }).fill(student.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await expect(card).toBeVisible();

  // The account menu offers it too.
  for (const button of await page.getByRole('button', { name: /^Your account/ }).all()) {
    if (await button.isVisible()) {
      await button.click();
      break;
    }
  }
  const menu = page.getByRole('dialog');
  await expect(menu.getByRole('button', { name: 'Install the app' })).toBeVisible();
  await expectAccessible(page);
  await menu.getByRole('button', { name: 'Close' }).click();

  // Installing uses the offer once; the invitation then goes.
  await card.getByRole('button', { name: 'Install' }).click();
  expect(await page.evaluate(() => Reflect.get(window, 'installPrompted'))).toBe(true);
  await expect(card).toBeHidden();
});

test('an iPhone gets the steps to add the app to its Home Screen, on the page and in the menu', async ({
  browser,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  const iphone = await browser.newContext({
    baseURL: String(baseURL),
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
  });
  const page = await iphone.newPage();
  await page.goto('/');
  const card = page.getByRole('region', { name: 'Install the app' });
  await expect(card.getByText(/to your Home Screen/)).toBeVisible();
  await expect(card.getByText(/Add to Home Screen/)).toBeVisible();
  await expectAccessible(page);
  await card.getByRole('button', { name: 'Got it' }).click();
  await expect(card).toBeHidden();

  // After signing in, the account menu keeps the steps one tap away.
  await page.getByLabel('Email').fill(student.email);
  await page.getByLabel('Password', { exact: true }).fill(student.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  for (const button of await page.getByRole('button', { name: /^Your account/ }).all()) {
    if (await button.isVisible()) {
      await button.click();
      break;
    }
  }
  const menu = page.getByRole('dialog');
  await menu.getByText('Install the app').click();
  await expect(menu.getByText(/Add to Home Screen/)).toBeVisible();
  await expectAccessible(page);
  await iphone.close();
});
