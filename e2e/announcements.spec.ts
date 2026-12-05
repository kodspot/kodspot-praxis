// Journey J10 in the browser (PLAN.md Phase 9 QA script): the principal publishes to one batch; a
// student of that batch finds it unread in the inbox and reads all of it; a student of another
// batch never sees it; the principal sees who has read it. With notifications blocked the inbox
// still works. (A real push needs a real phone and push service: Phase 0B.)
import { expect, test } from '@playwright/test';
import {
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
  const [principal, student, other] = await Promise.all([
    makePerson(request, base, 'principal'),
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
  await expectAccessible(boss);
  await sheet.getByRole('button', { name: 'Publish' }).click();
  await expect(sheet.getByRole('status')).toHaveText('Published to 1 person.');
  await boss.keyboard.press('Escape');
  await expect(boss.getByRole('button', { name: new RegExp(title) })).toContainText(
    'Read by 0 of 1',
  );

  // The student of the batch: unread in the inbox, all of it on opening, a choice about push.
  const pupil = await newPage();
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
