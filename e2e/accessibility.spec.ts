// The accessibility pass (PLAN.md Phase 13): every address, for every role, as it opens (or as
// it refuses that role), while it loads, and when the server fails. Offline is in
// offline-states.spec.ts, on the build with the service worker.
import { pastRetries, ROLES, SCREENS, settled, signedInAs } from './screens.ts';
import { expect, test, expectAccessible, makePerson } from './support.ts';

/** Answered by the server as usual: who is signed in, and signing in. */
const passes = (url: string) => /\/api\/(bootstrap|auth\/)/.test(new URL(url).pathname);

for (const role of ROLES) {
  test(`every screen is accessible to a ${role}, as it opens or refuses`, async ({
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    await signedInAs(page, role, await makePerson(request, String(baseURL), role));
    for (const screen of SCREENS) {
      await test.step(screen, async () => {
        await page.goto(screen);
        await settled(page);
        await expectAccessible(page);
      });
    }
  });

  test.describe('in the dark look', () => {
    // The device's dark setting turns the app dark; every colour pair must still be readable.
    test.use({ colorScheme: 'dark' });
    test.skip(({ isMobile }) => !isMobile, 'Phone only: the same tokens on every layout');

    test(`every screen is accessible to a ${role} in the dark look`, async ({
      page,
      request,
      baseURL,
    }) => {
      test.setTimeout(180_000);
      await signedInAs(page, role, await makePerson(request, String(baseURL), role));
      await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
      for (const screen of SCREENS) {
        await test.step(screen, async () => {
          await page.goto(screen);
          await settled(page);
          await expectAccessible(page);
        });
      }
    });
  });

  test.describe(() => {
    // The states are the same components on every layout; the laptop's is covered as it opens.
    test.skip(({ isMobile }) => !isMobile, 'Phone only');

    test(`every screen is accessible to a ${role} while it loads`, async ({
      page,
      request,
      baseURL,
    }) => {
      test.setTimeout(180_000);
      await signedInAs(page, role, await makePerson(request, String(baseURL), role));
      // Never answered: each screen stays in its loading state.
      await page.route('**/api/**', (route) =>
        passes(route.request().url()) ? route.continue() : undefined,
      );
      for (const screen of SCREENS) {
        await test.step(screen, async () => {
          await page.goto(screen);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await expectAccessible(page);
        });
      }
    });

    test(`every screen is accessible to a ${role} when the server fails`, async ({
      page,
      request,
      baseURL,
    }) => {
      test.setTimeout(180_000);
      await signedInAs(page, role, await makePerson(request, String(baseURL), role));
      await page.route('**/api/**', (route) =>
        passes(route.request().url())
          ? route.continue()
          : route.fulfill({
              status: 500,
              json: { error: 'internal', message: 'Something went wrong.', requestId: 'req-test' },
            }),
      );
      await page.clock.install();
      for (const screen of SCREENS) {
        await test.step(screen, async () => {
          await page.goto(screen);
          await pastRetries(page);
          await expectAccessible(page);
        });
      }
    });
  });
}

test('on a phone every place is in reach of the tab bar, each tab big enough to tap (found 6 Dec 2026)', async ({
  page,
  request,
  baseURL,
  isMobile,
}) => {
  test.skip(!isMobile, 'The tab bar is the phone layout');
  await signedInAs(page, 'principal', await makePerson(request, String(baseURL), 'principal'));
  const bar = page.getByRole('navigation', { name: 'Main' });
  const width = page.viewportSize()?.width ?? 0;
  for (const tab of await bar.locator('a, button').all()) {
    const box = await tab.boundingBox();
    // On the screen, and 44 px or more across (DESIGN_SYSTEM.md, touch targets).
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width).toBe(true);
  }
  await bar.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('dialog', { name: 'More' })).toBeVisible();
  await expectAccessible(page);
  // A tap on the sheet's own edge keeps it open; Escape closes it, back to "More".
  await page.getByRole('dialog').click({ position: { x: 8, y: 8 } });
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(bar.getByRole('button', { name: 'More' })).toBeFocused();
  await bar.getByRole('button', { name: 'More' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Security' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page).toHaveURL(/\/security$/);
});

test('every signed-out screen is accessible', async ({ page }) => {
  for (const screen of ['/', '/forgot', '/reset', '/welcome']) {
    await test.step(screen, async () => {
      await page.goto(screen);
      await settled(page);
      await expectAccessible(page);
    });
  }
});

test('follows the device between light and dark while open, unless a look was saved (review, 6 Dec 2026)', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-mode', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-mode', 'dark');
  // A look saved on this device since (as /dev/ui does) wins over the device's setting.
  await page.evaluate(() => {
    localStorage.setItem('praxis.mode', 'dark');
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(300);
  await expect(html).toHaveAttribute('data-mode', 'dark');
});
