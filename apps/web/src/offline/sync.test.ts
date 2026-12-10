// What waits on a phone is sent in full even when the phone is too full to note each step as sent
// (review, 10 Dec 2026).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pending, PendingPhoto } from './sync.ts';

const outbox = new Map<string, Pending>();
const photos = new Map<string, PendingPhoto>();
const calls: string[] = [];
let full = false;
/** A call the server turns down with a 400. */
let refused = '';

const { ApiError } = vi.hoisted(() => ({
  ApiError: class extends Error {
    readonly status: number;
    constructor(status: number) {
      super('Turned down');
      this.status = status;
    }
  },
}));

vi.mock('./store.ts', () => {
  const stores: Record<string, Map<string, unknown>> = { outbox, photos, cache: new Map() };
  return {
    read: async (store: string, key: string) => stores[store]?.get(key),
    readAll: async (store: string) => [...(stores[store]?.values() ?? [])],
    remove: async (store: string, key: string) => void stores[store]?.delete(key),
    write: async (store: string, key: string, value: unknown) => {
      if (full) throw new DOMException('The phone is full', 'QuotaExceededError');
      stores[store]?.set(key, value);
    },
  };
});
vi.mock('../api.ts', () => ({
  ApiError,
  apiJson: async (path: string, method: string) => {
    calls.push(`${method} ${path}`);
    if (path === refused) throw new ApiError(400);
    return {};
  },
}));
vi.stubGlobal('navigator', {
  onLine: true,
  locks: { request: (_name: string, work: () => unknown) => work() },
});
const { syncAll } = await import('./sync.ts');

const waits = (recordId: string): Pending => ({
  recordId,
  patch: { pax: 6 },
  lines: { lines: [], knownIds: [] },
  submit: true,
});
const everyStep = (id: string) => [
  `PATCH /api/records/${id}`,
  `PUT /api/records/${id}/lines`,
  `POST /api/records/${id}/submit`,
];

afterEach(() => {
  outbox.clear();
  calls.length = 0;
  full = false;
  refused = '';
});

describe('syncAll', () => {
  it('sends every step of every record in order, and nothing waits after', async () => {
    outbox.set('a', waits('a')).set('b', waits('b'));
    await syncAll();
    expect(calls).toEqual([...everyStep('a'), ...everyStep('b')]);
    expect(outbox.size).toBe(0);
  });

  it('does so on a phone with no room left too', async () => {
    outbox.set('a', waits('a')).set('b', waits('b'));
    full = true;
    await syncAll();
    expect(calls).toEqual([...everyStep('a'), ...everyStep('b')]);
    expect(outbox.size).toBe(0);
  });

  it('a record turned down never holds back the next, even where the reason cannot be noted', async () => {
    outbox.set('a', waits('a')).set('b', waits('b'));
    full = true;
    refused = '/api/records/a/submit';
    await syncAll();
    expect(calls).toEqual([...everyStep('a'), ...everyStep('b')]);
    expect([...outbox.keys()]).toEqual(['a']);
  });
});
