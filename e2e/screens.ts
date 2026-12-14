// Every address of the app, and how to tell a screen is drawn: for the accessibility sweeps.
import type { Page } from '@playwright/test';
import { expect, signIn, staffWithPasskey, type TestPerson } from './support.ts';

/** An id that names nothing: the screen's "not found". */
const NOTHING = '00000000-0000-7000-8000-000000000000';

export const SCREENS = [
  '/',
  '/security',
  '/inbox',
  '/privacy',
  '/appearance',
  '/rights',
  '/settings',
  '/people',
  '/people/import',
  '/academic',
  '/catalogue',
  '/sessions',
  '/sessions/new',
  `/sessions/${NOTHING}/plan`,
  `/sessions/${NOTHING}/live`,
  `/sessions/${NOTHING}/screen`,
  `/labs/${NOTHING}/screen`,
  `/sessions/${NOTHING}/attendance`,
  '/attendance',
  '/records',
  `/records/${NOTHING}`,
  `/records/${NOTHING}/share`,
  '/reviews',
  `/reviews/${NOTHING}`,
  '/journal',
  '/announcements',
  `/announcements/${NOTHING}`,
  '/audit',
];

export const ROLES = ['principal', 'professor', 'student'] as const;

const loading = (page: Page) => page.locator('[role="status"][aria-label]');

/** Drawn, and nothing still loading. */
export async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(loading(page)).toHaveCount(0);
}

/**
 * Past a failing screen's retries (1, 2 and 4 seconds) to its error state, with the page's clock
 * installed. Each retry is set only once the one before has failed, so the clock moves in steps.
 */
export async function pastRetries(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(async () => {
    await page.clock.runFor(5_000);
    await expect(loading(page)).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await settled(page);
}

export async function signedInAs(
  page: Page,
  role: (typeof ROLES)[number],
  person: TestPerson,
): Promise<void> {
  if (role === 'student') {
    await signIn(page, person);
    await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  } else await staffWithPasskey(page, person);
}
