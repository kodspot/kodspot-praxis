// Journey J10 in the browser (PLAN.md Phase 9 QA script): the principal publishes to one batch; a
// student of that batch finds it unread in the inbox and reads all of it; a student of another
// batch never sees it; the principal sees who has read it. The phone is asked about notifications
// only after a tap (J10.4); an iPhone outside the installed app is told to add it to the Home
// Screen first; with notifications blocked the inbox still works. (A real push needs a real phone
// and push service: Phase 0B.)
import { createECDH, randomBytes } from 'node:crypto';
import { type Page } from '@playwright/test';
import {
  expect,
  test,
  expectAccessible,
  idOf,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the principal reaches one batch, and sees who has read it', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, student, other, onIphone] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await newPage();
  await staff(boss, principal);
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `N-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchName = `Notices ${t}`;
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: batchName,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });

  // The principal writes to the batch.
  const title = `Whites check on Monday ${t}`;
  await boss.goto('/announcements');
  await boss.getByRole('button', { name: 'New announcement' }).click();
  const sheet = boss.getByRole('dialog');
  await sheet.getByLabel('Title').fill(title);
  await sheet.getByLabel('Message').fill('Bring clean whites.\nShoes polished.');
  await sheet.getByLabel('Send to').selectOption('batch');
  await sheet.getByLabel('Batch').selectOption({ label: batchName });
  // The button fades in as it becomes usable; checked once it has.
  await expect(sheet.getByRole('button', { name: 'Publish' })).toHaveCSS('opacity', '1');
  await expectAccessible(boss);
  await sheet.getByRole('button', { name: 'Publish' }).click();
  await expect(sheet.getByRole('status')).toHaveText('Published to 1 person.');
  await boss.keyboard.press('Escape');
  await expect(boss.getByRole('button', { name: new RegExp(title) })).toContainText(
    'Read by 0 of 1',
  );

  // The student of the batch: unread in the inbox, all of it on opening, a choice about push.
  // A phone never asked before (headless Chromium starts at "denied"); its prompt is watched and
  // answered "no": it must never be asked on its own.
  const pupilContext = await browser.newContext();
  // Counted in sessionStorage, so every page of the visit counts, from the home screen on.
  await pupilContext.addInitScript(() => {
    let permission: NotificationPermission = 'default';
    Object.defineProperty(Notification, 'permission', { get: () => permission });
    Notification.requestPermission = async () => {
      sessionStorage.setItem('asks', String(Number(sessionStorage.getItem('asks') ?? 0) + 1));
      permission = 'denied';
      return permission;
    };
  });
  const asks = () => pupil.evaluate(() => Number(sessionStorage.getItem('asks') ?? 0));
  const pupil = await pupilContext.newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await pupil.goto('/inbox');
  const item = pupil.getByRole('button', { name: new RegExp(title) });
  await expect(item).toContainText('Unread');
  await expect(pupil.getByRole('heading', { name: 'Notifications on this phone' })).toBeVisible();
  await item.click();
  await expect(item).toContainText('Shoes polished.');
  await expect(item).not.toContainText('Unread');
  await expectAccessible(pupil);
  // J10.4: nothing asked on opening the app or the inbox; asked once, on the tap.
  expect(await asks()).toBe(0);
  await pupil.getByRole('button', { name: 'Turn on notifications' }).click();
  await expect(pupil.getByText(/blocked for this site/)).toBeVisible();
  expect(await asks()).toBe(1);

  // J10.4: an iPhone, outside the installed app, has no push; it is told how to get it.
  const iphone = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  await iphone.addInitScript(() => Reflect.deleteProperty(window, 'PushManager'));
  const safari = await iphone.newPage();
  await signIn(safari, onIphone);
  await expect(safari.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await safari.goto('/inbox');
  // In the page itself: the closed account menu now holds the install steps too.
  await expect(safari.getByRole('main').getByText(/Add to Home Screen/)).toBeVisible();
  await expect(safari.getByRole('button', { name: 'Turn on notifications' })).toHaveCount(0);

  // A student of another batch, with notifications blocked: no announcement, the inbox still works.
  const elsewhere = await browser.newContext();
  await elsewhere.addInitScript(() =>
    Object.defineProperty(Notification, 'permission', { get: () => 'denied' }),
  );
  const outsider = await elsewhere.newPage();
  await signIn(outsider, other);
  await expect(outsider.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await outsider.goto('/inbox');
  await expect(outsider.getByText(/blocked for this site/)).toBeVisible();
  await expect(outsider.getByText(title)).toHaveCount(0);

  // The principal sees who has read it.
  await boss.getByRole('button', { name: new RegExp(title) }).click();
  await expect(boss.getByRole('heading', { name: /Read by 1 of 1/ })).toBeVisible();
  await expect(boss.getByText(/^Read /)).toBeVisible();
});

/**
 * A browser that already holds a push subscription, as one left behind when a sign-in ended
 * without the sign-out button. The page sees permission granted and that subscription; whether it
 * was unsubscribed is kept in sessionStorage. (Real subscriptions need a push service: Phase 0B.)
 */
async function phoneWithSubscription(page: Page, ownerId: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const subscription = {
    endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${randomBytes(8).toString('hex')}`,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
  await page.addInitScript(
    ({ endpoint, p256dh, auth, owner }) => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('praxis-push-owner', owner);
      }
      Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
      const sub = {
        endpoint,
        toJSON: () => ({ endpoint, keys: { p256dh, auth } }),
        unsubscribe: async () => {
          sessionStorage.setItem('unsubscribed', '1');
          return true;
        },
      };
      Reflect.set(navigator.serviceWorker, 'getRegistration', async () => ({
        pushManager: {
          getSubscription: async () => (sessionStorage.getItem('unsubscribed') ? null : sub),
        },
      }));
    },
    { ...subscription, owner: ownerId },
  );
  const saves: number[] = [];
  page.on('response', (response) => {
    if (
      response.url().endsWith('/api/push/subscriptions') &&
      response.request().method() === 'POST'
    )
      saves.push(response.status());
  });
  return saves;
}

test('a phone that changes hands never carries notifications over without a tap', async ({
  browser,
  request,
  baseURL,
}) => {
  const base = String(baseURL);
  const [first, second] = await Promise.all([
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
  ]);
  // The first person turned notifications on here; now the second signs in on the same phone.
  const page = await (await browser.newContext()).newPage();
  const saves = await phoneWithSubscription(page, first.id);
  await signIn(page, second);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('unsubscribed'))).toBe('1');
  expect(saves).toEqual([]);

  // The person who turned it on keeps it: their subscription is renewed on the server.
  const own = await (await browser.newContext()).newPage();
  const kept = await phoneWithSubscription(own, second.id);
  await signIn(own, second);
  await expect(own.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await expect.poll(() => kept).toEqual([200]);
  expect(await own.evaluate(() => sessionStorage.getItem('unsubscribed'))).toBeNull();
});
