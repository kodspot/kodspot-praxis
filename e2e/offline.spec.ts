// The app shell opens with the network off (PLAN.md Phase 0A QA script). Runs against the
// production build served by the API, because only that build has the service worker.
import { expect, test } from '@playwright/test';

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
