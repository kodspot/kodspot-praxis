import { AxeBuilder } from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export interface TestPerson {
  id: string;
  email: string;
  password: string;
}

function isPerson(value: unknown): value is TestPerson {
  return (
    typeof value === 'object' &&
    value !== null &&
    ['id', 'email', 'password'].every((key) => typeof Reflect.get(value, key) === 'string')
  );
}

/** A synthetic person in the college of baseURL, made through the dev-only test API. */
export async function makePerson(
  request: APIRequestContext,
  baseURL: string,
  role: 'principal' | 'professor' | 'student',
  options: { mustChangePassword?: boolean; noticeAccepted?: boolean } = {},
): Promise<TestPerson> {
  const secret = process.env.TEST_API_SECRET;
  if (!secret) throw new Error('TEST_API_SECRET is not set');
  // Node does not resolve *.localhost the way browsers do: connect to the loopback address and
  // name the college in the Host header.
  const url = new URL('/api/test/people', baseURL);
  const host = url.host;
  if (url.hostname.endsWith('.localhost')) url.hostname = '127.0.0.1';
  const response = await request.post(url.toString(), {
    headers: { 'x-test-api-secret': secret, origin: baseURL, host },
    data: { role, ...options },
  });
  expect(response.status(), await response.text()).toBe(200);
  const body: unknown = await response.json();
  if (!isPerson(body)) throw new Error('The test API answered with an unexpected shape');
  return body;
}

export async function signIn(
  page: Page,
  person: Pick<TestPerson, 'email' | 'password'>,
): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** No serious or critical WCAG 2.2 AA violations on the page as it is now. */
export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const serious = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${v.id}: ${v.help} (${v.nodes
          .map((n) => n.target.join(' '))
          .slice(0, 3)
          .join(' | ')})`,
    );
  expect(serious).toEqual([]);
}

/** A platform authenticator with fingerprint or face, as Chromium's DevTools protocol offers. */
export async function addVirtualAuthenticator(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}
