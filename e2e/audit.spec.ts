// The audit log in the browser: the principal opens it from Settings, filters it by action, reads
// an entry's details, and checks that no entry was altered. (Paging, permissions, other colleges and
// a tampered entry are proved in apps/api/test/audit.int.test.ts.)
import {
  expect,
  expectAccessible,
  makePerson,
  pageApi as api,
  staffWithPasskey as staff,
  tag,
  test,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the principal reads the audit log and checks its chain', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  const student = await makePerson(request, String(baseURL), 'student');
  await staff(page, principal);
  // Something of theirs to find.
  await api(page, 'PATCH', `/api/people/${student.id}`, { name: `Audit ${tag()}` });

  await page.goto('/settings');
  await page.getByRole('link', { name: 'Open the audit log' }).click();
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  await page.getByLabel('Action starts with').fill('person.updated');
  await expect(page.getByText('person.updated').first()).toBeVisible();
  await page.getByText('Details').first().click();
  await expect(page.getByText(/"fields"/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Check that no entry was altered' }).click();
  await expect(page.getByRole('status')).toHaveText(/entries are as they were written/);
  await expectAccessible(page);
});
