// The accessibility pass, offline (PLAN.md Phase 13): every address, for every role, on the
// production build (only it has the service worker). Signed in, then the network goes; each
// address opens from the phone and says it is offline.
import { pastRetries, ROLES, SCREENS, signedInAs } from './screens.ts';
import { expect, test, expectAccessible, makePerson } from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

for (const role of ROLES) {
  test(`every screen is accessible to a ${role} offline`, async ({
    page,
    context,
    request,
    baseURL,
  }) => {
    test.setTimeout(240_000);
    await signedInAs(page, role, await makePerson(request, String(baseURL), role));
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);
    await context.setOffline(true);
    // A new page of the same phone: one with a DevTools session of its own (the virtual passkey)
    // ignores the offline switch for its later visits.
    const phone = await context.newPage();
    await phone.clock.install();
    for (const screen of SCREENS) {
      await test.step(screen, async () => {
        await phone.goto(screen);
        await pastRetries(phone);
        await expect(phone.getByText('You are offline.', { exact: false }).first()).toBeVisible();
        await expectAccessible(phone);
      });
    }
  });
}
