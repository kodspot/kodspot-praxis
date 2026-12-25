// Journey J12 in the browser (PLAN.md Phase 12 QA script): the principal blocks a signed-in student
// and their next tap finds them signed out; unblocks; deletes and undoes it; and selects six people
// to delete, which needs the typed phrase. (The 15 days themselves, and the erasure after them,
// are proved with the clock moved, in apps/api/test/removal.int.test.ts.)
import {
  expect,
  test,
  expectAccessible,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the principal blocks at once, deletes with an undo, and confirms six at once', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const [principal, student, ...six] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
    ...Array.from({ length: 6 }, () => makePerson(request, base, 'student')),
  ]);
  const boss = await (await browser.newContext()).newPage();
  await staff(boss, principal);
  // Names of their own, to find them in the shared college's list.
  await api(boss, 'PATCH', `/api/people/${student.id}`, { name: `Kept ${t}` });
  for (const [i, person] of six.entries())
    await api(boss, 'PATCH', `/api/people/${person.id}`, { name: `Bulk ${t} ${i + 1}` });

  // The student is signed in and using the app.
  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();

  // Blocked: their next tap finds them signed out (J12.1).
  await boss.goto('/people');
  await boss.getByLabel('Search').fill(`Kept ${t}`);
  await boss.getByRole('button', { name: new RegExp(`Kept ${t}`) }).click();
  const sheet = boss.getByRole('dialog');
  await sheet.getByLabel('Reason').fill('Shared their login');
  await sheet.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(sheet.getByText(/Blocked: signed out everywhere/)).toBeVisible();
  await expectAccessible(boss);
  await pupil.getByRole('link', { name: /Inbox/ }).first().click();
  await expect(pupil.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  // Unblocked; then deleted, and the deletion undone (J12.2).
  await sheet.getByRole('button', { name: 'Unblock' }).click();
  await expect(sheet.getByText(/Unblocked: they can sign in again/)).toBeVisible();
  await sheet.getByLabel('Reason').fill('Left the college');
  await sheet.getByRole('button', { name: 'Delete account' }).click();
  await expect(sheet.getByText(/will be erased on .* unless you undo it/)).toBeVisible();
  await expect(sheet.getByText(/To be erased on/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Undo the deletion' }).click();
  await expect(sheet.getByText('The deletion is undone.')).toBeVisible();
  await boss.keyboard.press('Escape');

  // Six at once: the typed phrase is needed (J12.4).
  await boss.getByLabel('Search').fill(`Bulk ${t}`);
  for (let i = 1; i <= 6; i += 1) await boss.getByLabel(`Select Bulk ${t} ${i}`).check();
  await expect(boss.getByRole('status').filter({ hasText: '6 selected' })).toBeVisible();
  await boss.getByRole('button', { name: 'Delete selected' }).click();
  const bulk = boss.getByRole('dialog');
  await bulk.getByLabel('Reason').fill('End of the year');
  const go = bulk.getByRole('button', { name: 'Confirm' });
  await expect(go).toBeDisabled();
  await bulk.getByLabel('Type DELETE 6 to confirm').fill('DELETE 6');
  await go.click();
  await expect(bulk.getByRole('status')).toHaveText('Done for 6.');
  await boss.keyboard.press('Escape');
  await expect(boss.getByText('Being deleted')).toHaveCount(6);
});

test('another principal’s sheet offers no sign-in, block or delete: KodSpot support does that (audit A56)', async ({
  browser,
  request,
  baseURL,
}) => {
  const base = String(baseURL);
  const t = tag();
  const [principal, other] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'principal'),
  ]);
  const boss = await (await browser.newContext()).newPage();
  await staff(boss, principal);
  await api(boss, 'PATCH', `/api/people/${other.id}`, { name: `Head ${t}` });
  await boss.goto('/people');
  await boss.getByLabel('Search').fill(`Head ${t}`);
  await boss.getByRole('button', { name: new RegExp(`Head ${t}`) }).click();
  const sheet = boss.getByRole('dialog');
  await expect(sheet.getByText(/changed only by KodSpot support/)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Block', exact: true })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Make a one-time password' })).toHaveCount(0);
});
