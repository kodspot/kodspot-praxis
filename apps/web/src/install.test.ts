import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const fresh = () => import('./install.ts');
const memoryStorage = () => {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
  };
};
const DAY = 24 * 60 * 60 * 1000;
const later = (days: number) => Date.now() + days * DAY;

describe('"Not now" on the install invitation', () => {
  it('lasts 14 days across reloads, separately for the sign-in page and the app', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    (await fresh()).hide('sign-in');
    // A reload: the module starts again and reads what was saved.
    vi.resetModules();
    const { hiddenAt } = await fresh();
    expect(hiddenAt('sign-in', later(13))).toBe(true);
    expect(hiddenAt('sign-in', later(15))).toBe(false);
    expect(hiddenAt('app', later(0))).toBe(false);
  });

  it('comes back after 14 days', async () => {
    const storage = memoryStorage();
    storage.setItem('praxis-install-hidden:app', String(Date.now() - 15 * DAY));
    vi.stubGlobal('localStorage', storage);
    const { hiddenAt } = await fresh();
    expect(hiddenAt('app')).toBe(false);
  });

  it('never throws when the browser blocks site data, and still works until the page reloads', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    const { hide, hiddenAt } = await fresh();
    expect(hiddenAt('sign-in')).toBe(false);
    expect(() => hide('sign-in')).not.toThrow();
    expect(hiddenAt('sign-in')).toBe(true);
  });

  it('never throws when there is no localStorage at all', async () => {
    vi.stubGlobal('localStorage', undefined);
    const { hide, hiddenAt } = await fresh();
    expect(hiddenAt('app')).toBe(false);
    hide('app');
    expect(hiddenAt('app')).toBe(true);
  });
});
