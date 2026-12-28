import { createHmac, randomBytes } from 'node:crypto';
import { AxeBuilder } from '@axe-core/playwright';
import {
  test as base,
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

/**
 * Every spec's `test`: the extra browser contexts a test opens (one per phone) are closed when it
 * ends. Left open, they piled up in the shared browser until a long run failed with
 * net::ERR_INSUFFICIENT_RESOURCES (found 6 Dec 2026). The test's own `context` is set up first, so
 * Playwright still closes it and keeps its trace.
 */
export const test = base.extend<{ closesItsContexts: undefined }>({
  closesItsContexts: [
    async ({ browser, context }, use) => {
      const before = new Set([...browser.contexts(), context]);
      await use(undefined);
      await Promise.all(
        browser
          .contexts()
          .filter((opened) => !before.has(opened))
          .map((opened) => opened.close()),
      );
    },
    { auto: true },
  ],
});
export { expect };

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
  role: 'principal' | 'professor' | 'student' | 'stores_manager' | 'chef',
  options: { mustChangePassword?: boolean; noticeAccepted?: boolean; ageConfirmed?: boolean } = {},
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

const WCAG_22_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** No serious or critical WCAG 2.2 AA violations on the page as it is now. */
export async function expectAccessible(page: Page): Promise<void> {
  // Once fades and moves are over (a re-enabled button fades back in): axe measures what it sees.
  // Those running now, asked again until each is done or gone: an animation's own "finished" promise
  // may never settle when its element goes meanwhile (found 10 Dec 2026).
  const running = await page.evaluateHandle(() =>
    document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity),
  );
  await page.waitForFunction((all) => all.every((a) => a.playState !== 'running'), running);
  await running.dispose();
  // In the page, and only the violations in full: the default copies every node's result into a
  // second page, which on a big screen (the local test colleges' catalogue of thousands, grown
  // run by run) took over a minute or crashed it. Our pages have no frames of their own to enter.
  // The options first: \`options()\` replaces them all, so after \`withTags\` it would drop the tags,
  // and with them WCAG 2.2's target size, which axe runs only when asked by tag (review, 6 Dec 2026).
  const results = await new AxeBuilder({ page })
    .options({ resultTypes: ['violations'] })
    .withTags(WCAG_22_AA)
    .setLegacyMode(true)
    .analyze();
  expect(results.toolOptions.runOnly).toEqual({ type: 'tag', values: WCAG_22_AA });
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

export const tag = () => randomBytes(3).toString('hex');

const MAILPIT = 'http://127.0.0.1:18025';

/**
 * The first match of `pattern` in the emails to this address that Mailpit caught, newest first.
 * Waits up to 30 seconds for the worker to send it.
 */
export async function mailMatching(
  request: APIRequestContext,
  to: string,
  pattern: RegExp,
): Promise<string> {
  let found = '';
  await expect
    .poll(
      async () => {
        const search = await request.get(
          `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
        );
        const list: { messages?: { ID: string }[] } = await search.json();
        for (const { ID } of list.messages ?? []) {
          const message: { Text?: string } = await (
            await request.get(`${MAILPIT}/api/v1/message/${ID}`)
          ).json();
          found = pattern.exec(message.Text ?? '')?.[0] ?? '';
          if (found) break;
        }
        return found;
      },
      { timeout: 30_000, message: `an email matching ${pattern} reaches Mailpit` },
    )
    .not.toBe('');
  return found;
}

/** Today in the test college, which keeps the default time zone. */
export const todayInCollege = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
/**
 * The college's time now, as "HH:MM": a practical that starts now is open for picking for the
 * college's 30 minutes, as on a real day (Phase 15e).
 */
export const nowInCollege = (minutesFromNow = 0) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(Date.now() + minutesFromNow * 60_000));
/**
 * A time of today far from now, so attendance does not open by itself around it (Phase 15g): three
 * hours on, which past midnight is early today.
 */
export const awayFromNow = () => nowInCollege(180);

/**
 * Staff sign in and add a passkey, which also counts as a fresh check for sensitive actions. The
 * virtual passkey is Chromium's alone: elsewhere (WebKit, the iPhone project) staff set up an
 * authenticator app instead, whose code is the same fresh check (audit A36).
 */
export async function staffWithPasskey(page: Page, person: TestPerson): Promise<void> {
  if (page.context().browser()?.browserType().name() !== 'chromium')
    return staffWithCode(page, person);
  await addVirtualAuthenticator(page);
  await signIn(page, person);
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
}

/** Staff sign in and set up an authenticator app through the page's own calls, then home. */
async function staffWithCode(page: Page, person: TestPerson): Promise<void> {
  await signIn(page, person);
  await expect(page.getByRole('button', { name: 'Add a passkey' })).toBeVisible();
  const enabled = await pageApi(page, 'POST', '/api/auth/two-factor/enable', {
    password: person.password,
  });
  const uri = new URL(String(Reflect.get(Object(enabled), 'totpURI') ?? ''));
  await pageApi(page, 'POST', '/api/auth/two-factor/verify-totp', {
    code: totp(uri.searchParams.get('secret') ?? ''),
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
}

/** Opens a place from the main navigation: a tab, or on a phone perhaps under "More". */
export async function openFromNav(page: Page, name: string): Promise<void> {
  const bar = page.getByRole('navigation', { name: 'Main' });
  const tab = bar.getByRole('link', { name, exact: true });
  if (await tab.isVisible()) return tab.click();
  await bar.getByRole('button', { name: 'More' }).click();
  await page.getByRole('dialog').getByRole('link', { name, exact: true }).click();
}

/** A call the signed-in page makes itself: same origin, its own cookies. Returns the answer. */
export async function pageApi(
  page: Page,
  method: string,
  path: string,
  data?: object,
): Promise<unknown> {
  const result = await page.evaluate(
    async ([verb, url, body]) => {
      const response = await fetch(url, {
        method: verb,
        headers: { 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, text: await response.text() };
    },
    [method, path, data] as const,
  );
  expect(result.status, result.text).toBe(200);
  return JSON.parse(result.text);
}

export const idOf = (value: unknown) => String(Reflect.get(Object(value), 'id') ?? '');

/** RFC 6238 TOTP, as an authenticator app computes it from the key shown under the QR code. */
export function totp(base32Secret: string, now = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of base32Secret.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? []);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

/** The avatar opens the account menu: in the side rail on a laptop, in the top bar on a phone. */
export async function openAccount(page: Page): Promise<void> {
  const buttons = page.getByRole('button', { name: /^Your account/ });
  for (const button of await buttons.all()) {
    if (await button.isVisible()) return button.click();
  }
  throw new Error('No visible account button');
}

/**
 * Picks an option of one of the app's dropdowns (SelectField, Base UI's Select; 22 Dec 2026): opens
 * it, then clicks the option by its value, or by its visible label. It replaces Playwright's
 * `selectOption`, which works on a native select only.
 */
export async function choose(field: Locator, option: string | { label: string }): Promise<void> {
  await field.click();
  const list = field.page().getByRole('listbox');
  const item =
    typeof option === 'string'
      ? list.locator(`[role="option"][data-value="${option}"]`)
      : list.getByRole('option', { name: option.label, exact: true });
  await item.click();
  await expect(list).toBeHidden();
}

/** The labels a list offers, in order, as `toHaveText` on a native select's options checked them. */
export async function expectOptions(field: Locator, labels: string[]): Promise<void> {
  await field.click();
  const list = field.page().getByRole('listbox');
  await expect(list.getByRole('option')).toHaveText(labels);
  await field.page().keyboard.press('Escape');
  await expect(list).toBeHidden();
}
