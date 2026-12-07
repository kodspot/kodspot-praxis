// Finding your way (Kishan's dev check, 7 Dec 2026): every page has a way back, the account menu
// holds signing out, and the layout follows the window when it is resized, as in DevTools.
import type { Page } from '@playwright/test';
import { expect, makePerson, openFromNav, staffWithPasskey, test } from './support.ts';

/** The avatar opens the account menu: in the side rail on a laptop, in the top bar on a phone. */
async function openAccount(page: Page) {
  const buttons = page.getByRole('button', { name: /^Your account/ });
  for (const button of await buttons.all()) {
    if (await button.isVisible()) return button.click();
  }
  throw new Error('No visible account button');
}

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
  await openFromNav(page, 'Today');
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();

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
  await page.getByRole('button', { name: 'Import a list' }).click();
  await expect(page.getByRole('heading', { name: 'Import a list' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to People' }).click();
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();

  await page.goto('/audit');
  await page.getByRole('button', { name: 'Back to Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();

  await page.goto('/dev/ui');
  await page.getByRole('button', { name: 'Back to Today' }).click();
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
