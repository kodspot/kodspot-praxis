// The app shell opens with the network off (PLAN.md Phase 0A QA script). Runs against the
// production build served by the API, because only that build has the service worker.
import { expect, test, makePerson, signIn } from './support.ts';

test('the app opens offline with its own offline screen, not the browser error page', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  // Wait until the service worker has cached the shell and controls the page.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: /You are offline/ })).toBeVisible();
});

test('the look chosen on this device holds when the app opens offline (review, 10 Dec 2026)', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.evaluate(async () => {
    localStorage.setItem('praxis.direction', 'midnight');
    localStorage.setItem('praxis.mode', 'dark');
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);

  await context.setOffline(true);
  // The script that draws it before the first paint comes from the phone too, so nothing flashes.
  const script = page.waitForResponse('**/theme.js');
  await page.reload();
  expect((await script).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: /You are offline/ })).toBeVisible();
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-direction', 'midnight');
  await expect(html).toHaveAttribute('data-mode', 'dark');
});

test('an app left open learns of a new release when it comes back to view, and updates on a tap (audit A85)', async ({
  page,
  context,
  request,
  baseURL,
}) => {
  await signIn(page, await makePerson(request, String(baseURL), 'student'));
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  const update = page.getByRole('button', { name: 'Update now' });
  // Back in view: the release the page runs is still the server's, so nothing is offered.
  const checked = page.waitForResponse('**/precache.json');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  expect((await checked).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await expect(update).toHaveCount(0);

  // A release is deployed while the app stays open. Through the context: the service worker asks.
  await context.route('**/precache.json', (route) =>
    route.fulfill({ json: { build: 'next-release', assets: [] } }),
  );
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('A new version of the app is ready.')).toBeVisible();
  await context.unroute('**/precache.json');
  await page.evaluate(() => Reflect.set(window, 'beforeUpdate', true));
  await update.click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'beforeUpdate'))).toBeUndefined();
  await expect(update).toHaveCount(0);
});
