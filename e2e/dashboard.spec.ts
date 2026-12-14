// The principal's dashboard (Kishan, 9 Dec 2026): on the home screen, for the principal only.
import { expect, expectAccessible, makePerson, staffWithPasskey, test } from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the principal sees the college at a glance on the home screen; a professor does not', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staffWithPasskey(page, principal);
  const section = page.getByRole('region', { name: 'Your college at a glance' });
  await expect(section).toBeVisible();
  for (const label of [
    'Students',
    'Records this week',
    'Waiting for review',
    'Attendance, last 30 days',
  ])
    await expect(section.getByText(label, { exact: true })).toBeVisible();
  const chart = section.getByRole('group', { name: 'Records submitted, week by week' });
  await expect(chart.getByRole('img')).toHaveCount(8);
  // Each week's value is reachable without the chart: on focus, and in the table.
  await chart.getByRole('img').last().focus();
  await section.getByText('Show as a table').click();
  await expect(section.getByRole('table')).toBeVisible();
  await expectAccessible(page);
  // Each number opens the list behind it (Phase 15f); the review queue only for reviewers, which
  // a principal is not by default.
  await expect(section.getByRole('button', { name: /^Waiting for review/ })).toHaveCount(0);
  // Attendance opens the attendance by batch on this page: /attendance is the students' scanner,
  // which refused the principal (acceptance, 14 Dec 2026).
  await section.getByRole('button', { name: /^Attendance, last 30 days/ }).click();
  await expect(page.locator('#attendance-by-batch')).toBeFocused();
  await expect(page.locator('#attendance-by-batch')).toContainText('Attendance by batch');
  await expect(page).toHaveURL(/\/$|\/dashboard$/);
  await page
    .getByRole('region', { name: 'Your college at a glance' })
    .getByRole('button', { name: /^Students/ })
    .click();
  await expect(page).toHaveURL(/\/people$/);

  const professor = await makePerson(request, String(baseURL), 'professor');
  const other = await page
    .context()
    .browser()
    ?.newContext({ baseURL: String(baseURL) });
  const page2 = await other?.newPage();
  if (!page2) throw new Error('no second page');
  try {
    await staffWithPasskey(page2, professor);
    await expect(page2.getByRole('region', { name: 'Your college at a glance' })).toHaveCount(0);
  } finally {
    await other?.close();
  }
});
