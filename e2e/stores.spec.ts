// The principal sets up the stores in the browser (Phase 21b): turns them on, which makes the main
// store, adds a store and gives it to a Stores Manager, who can then sign in. (Who may do what,
// labs and archiving are proved in apps/api/test/stores.int.test.ts.)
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

test('the principal turns Stores on, adds a store and gives it to a Stores Manager', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const t = tag();
  const base = String(baseURL);
  const [principal, keeper] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'stores_manager'),
  ]);
  await staff(page, principal);
  // The college is shared by every test: its own setting comes back at the end.
  const before = await api(page, 'GET', '/api/settings/stores');
  try {
    await api(page, 'PUT', '/api/settings/stores', { enabled: false });
    await page.goto('/settings');
    const card = page.getByRole('heading', { name: 'Stores', exact: true }).locator('..');
    await expect(card.getByRole('switch', { name: 'Use Stores' })).not.toBeChecked();
    await card.getByRole('switch', { name: 'Use Stores' }).click();
    // Turning it on is all a college with one store does.
    await expect(card.getByText('Used by every lab that has no store of its own.')).toBeVisible();
    await card.getByLabel('New store’s name').fill(`Bakery store ${t}`);
    await card.getByRole('button', { name: 'Add store' }).click();
    await card.getByRole('button', { name: `Set up Bakery store ${t}` }).click();
    const sheet = page.getByRole('dialog');
    await expectAccessible(page);
    await sheet.getByRole('switch', { name: `Synthetic Tester · ${keeper.email}` }).click();
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(card.getByText(`Bakery store ${t} is saved.`)).toBeVisible();
    await expect(card.getByRole('listitem').filter({ hasText: `Bakery store ${t}` })).toContainText(
      'Managed by Synthetic Tester',
    );
    await expectAccessible(page);

    // The Stores Manager signs in as staff, with a second factor, and sees their store as theirs.
    const other = await (await browser.newContext()).newPage();
    await staff(other, keeper);
    const seen: unknown = await api(other, 'GET', '/api/stores');
    const list: unknown = Reflect.get(Object(seen), 'stores');
    const mine = (Array.isArray(list) ? list : [])
      .filter((s: unknown) => Reflect.get(Object(s), 'mine') === true)
      .map((s: unknown): unknown => Reflect.get(Object(s), 'name'));
    expect(mine).toEqual([`Bakery store ${t}`]);
  } finally {
    await api(page, 'PUT', '/api/settings/stores', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});
