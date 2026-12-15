// The college's name and logo in the browser (Kishan, 16 Dec 2026; ADR-0030): the principal adds a
// logo, sees it in the header and in the icon previews, and removes it again. The shared test
// college keeps its names: they are saved unchanged, then the logo is taken off.
import sharp from 'sharp';
import { expect, test, expectAccessible, makePerson, staffWithPasskey } from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a principal adds the college logo, sees the app icons, and removes it', async ({
  page,
  request,
  baseURL,
}) => {
  test.slow();
  await staffWithPasskey(page, await makePerson(request, String(baseURL), 'principal'));
  await page.goto('/settings');
  const card = page.getByRole('region', { name: 'College name and logo' });
  await expect(card.getByLabel('Full name')).not.toHaveValue('');
  await expect(card.getByText('How the app looks')).toBeVisible();
  await expectAccessible(page);

  // A large logo, several megabytes: the device makes it small before sending (the server takes 1 MB).
  const logo = await sharp({
    create: {
      width: 1600,
      height: 1600,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 40 },
    },
  })
    .png()
    .toBuffer();
  expect(logo.length).toBeGreaterThan(1_500_000);
  await card.locator('input[type="file"]').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: logo,
  });
  await expect(card.getByText(/Your logo is in place/)).toBeVisible();
  await expect(card.getByRole('img', { name: 'Logo' })).toBeVisible();
  // The header shows the logo, not the initials.
  await expect(
    page.locator('img[src^="/api/brand/logo"]').filter({ visible: true }).first(),
  ).toBeVisible();
  const icon = await page.request.get('/api/icon/apple-180.png');
  expect(icon.headers()['content-type']).toBe('image/png');

  await card.getByRole('button', { name: 'Remove the logo' }).click();
  await expect(card.getByText(/The logo is removed/)).toBeVisible();
  await expect(card.getByText(/No logo yet/)).toBeVisible();
});
