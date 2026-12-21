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
  choose,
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
    // What a student's sheet starts with: the principal's choice (Phase 21e).
    await expect(card.getByLabel('Price a student’s sheet starts with')).toHaveText(
      'The college’s rate in the Catalogue',
    );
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

// Phase 21c: the register in the browser, as a Stores Manager on a phone or a laptop.
test('a Stores Manager receives a delivery, records wastage and undoes it', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const t = tag();
  const base = String(baseURL);
  const [principal, keeper] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'stores_manager'),
  ]);
  await staff(page, principal);
  const before = await api(page, 'GET', '/api/settings/stores');
  try {
    await api(page, 'PUT', '/api/settings/stores', { enabled: true });
    const units = await api(page, 'GET', '/api/catalogue/units');
    const unit = (code: string) =>
      String(
        Reflect.get(
          Object(
            (Array.isArray(units) ? units : []).find(
              (u) => Reflect.get(Object(u), 'code') === code,
            ),
          ),
          'id',
        ),
      );
    for (const [name, code] of [
      [`Atta ${t}`, 'kg'],
      [`Ghee ${t}`, 'l'],
    ] as const)
      await api(page, 'POST', '/api/catalogue/ingredients', { name, defaultUnitId: unit(code) });
    const store = await api(page, 'POST', '/api/stores', { name: `Register store ${t}` });
    const storeId = String(Reflect.get(Object(store), 'id'));
    await api(page, 'PUT', `/api/stores/${storeId}/managers`, { userIds: [keeper.id] });

    const keep = await (await browser.newContext()).newPage();
    await staff(keep, keeper);
    await keep.goto('/stores');
    // A Stores Manager starts on the store they keep.
    await choose(keep.getByLabel('Store'), { label: `Register store ${t}` });
    await expect(keep.getByRole('button', { name: 'Receive' })).toBeVisible();
    await expectAccessible(keep);

    await keep.getByRole('button', { name: 'Receive' }).click();
    const bill = keep.getByRole('dialog');
    await bill.getByLabel('Supplier (optional)').fill('Belagavi Traders');
    const first = bill.getByRole('listitem', { name: 'Item 1' });
    await choose(first.getByLabel('Item 1: Ingredient'), { label: `Atta ${t}` });
    await first.getByLabel('Quantity').fill('2');
    await choose(first.getByLabel('Unit'), { label: 'kg' });
    await first.getByLabel('Paid for it (₹)').fill('110');
    await bill.getByRole('button', { name: 'Add another item' }).click();
    const second = bill.getByRole('listitem', { name: 'Item 2' });
    await choose(second.getByLabel('Item 2: Ingredient'), { label: `Ghee ${t}` });
    await second.getByLabel('Quantity').fill('500');
    await choose(second.getByLabel('Unit'), { label: 'ml' });
    await second.getByLabel('Paid for it (₹)').fill('320');
    await expect(bill.getByText('Bill total ₹430.00')).toBeVisible();
    await expectAccessible(keep);
    await bill.getByRole('button', { name: 'Save' }).click();
    await expect(keep.getByText('2 items received.')).toBeVisible();

    // Compact rows: the stock in the store's own units, and its worth.
    await keep.getByLabel('Search ingredients').fill(t);
    const atta = keep.getByRole('button', { name: new RegExp(`^Atta ${t}`, 'u') });
    await expect(atta).toContainText('2 kg');
    await expect(atta).toContainText('worth ₹110.00');
    await expect(keep.getByRole('button', { name: new RegExp(`^Ghee ${t}`, 'u') })).toContainText(
      '500 ml',
    );

    // Wastage leaves at the average cost; undoing it puts it back.
    await atta.click();
    const sheet = keep.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Record wastage' }).click();
    await sheet.getByLabel('Quantity').fill('500');
    await choose(sheet.getByLabel('Unit'), { label: 'g' });
    await sheet.getByLabel('Reason').fill('Damp');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet.getByText('1.5 kg')).toBeVisible();
    await expect(sheet.getByText('worth ₹82.50')).toBeVisible();
    await sheet.getByRole('button', { name: /^Undo Wastage/u }).click();
    await sheet.getByLabel('Reason').fill('Recorded twice by mistake');
    await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(sheet.getByText('worth ₹110.00')).toBeVisible();
    await expect(sheet.getByText('Undone')).toBeVisible();
    await expectAccessible(keep);

    // A minimum above the stock marks it low (Phase 21e).
    await sheet.getByRole('button', { name: 'Set minimum' }).click();
    await sheet.getByLabel('Least to keep').fill('3');
    await choose(sheet.getByLabel('Unit'), { label: 'kg' });
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet.getByText('Least to keep: 3 kg')).toBeVisible();
    await keep.keyboard.press('Escape');
    await expect(keep.getByRole('button', { name: new RegExp(`^Atta ${t}`, 'u') })).toContainText(
      'Low',
    );
    await expectAccessible(keep);
  } finally {
    await api(page, 'PUT', '/api/settings/stores', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});
