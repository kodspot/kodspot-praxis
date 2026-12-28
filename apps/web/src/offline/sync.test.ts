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
/** A call the server turns down with a 409 of this code. */
let conflict: { path: string; code: string; status?: number } | null = null;
/** A record the server no longer has (taken off by a professor). */
let gone = '';
const bodies: unknown[] = [];

const { ApiError } = vi.hoisted(() => ({
  ApiError: class extends Error {
    readonly status: number;
    readonly code: string;
    constructor(status: number, code = 'invalid_request') {
      super('Turned down');
      this.status = status;
      this.code = code;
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
  apiJson: async (path: string, method: string, payload?: unknown) => {
    calls.push(`${method} ${path}`);
    bodies.push(payload);
    if (path === refused) throw new ApiError(400);
    if (path === conflict?.path) throw new ApiError(conflict.status ?? 409, conflict.code);
    if (gone && path.startsWith(`/api/records/${gone}`)) throw new ApiError(404, 'not_found');
    return {};
  },
}));
const network = {
  onLine: true,
  locks: { request: (_name: string, work: () => unknown) => work() },
};
vi.stubGlobal('navigator', network);
const { dismissRefused, setActive, syncAll, waiting } = await import('./sync.ts');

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
  conflict = null;
  gone = '';
  bodies.length = 0;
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

  it('sends the submit with the sheet it was asked on, and keeps it when the sheet came back since (audit A21)', async () => {
    outbox.set('a', { ...waits('a'), returnedAt: null });
    conflict = { path: '/api/records/a/submit', code: 'stale' };
    await syncAll();
    expect(bodies.at(-1)).toEqual({ returnedAt: null });
    // Not taken for done: the student is told it did not go.
    expect(outbox.get('a')).toMatchObject({ problem: 'Turned down' });
    expect(outbox.get('a')?.submit).toBeUndefined();
  });

  it('does not count what the open sheet saves by itself while online, but always its waiting submit', async () => {
    outbox.set('a', { ...waits('a'), submit: undefined }).set('b', waits('b'));
    setActive('a');
    try {
      expect(await waiting()).toMatchObject({ changes: 1 });
      // Its save line says nothing of a submit, so the banner does (review).
      outbox.set('a', waits('a'));
      expect(await waiting()).toMatchObject({ changes: 2 });
      outbox.set('a', { ...waits('a'), submit: undefined });
      // Offline everything on the phone is said.
      network.onLine = false;
      expect(await waiting()).toMatchObject({ changes: 2 });
    } finally {
      network.onLine = true;
      setActive(null);
    }
    expect(await waiting()).toMatchObject({ changes: 2 });
  });

  it('takes a submit the server already has for done', async () => {
    outbox.set('a', waits('a'));
    conflict = { path: '/api/records/a/submit', code: 'locked' };
    await syncAll();
    expect(outbox.size).toBe(0);
    expect(await waiting()).toMatchObject({ changes: 0 });
  });

  it('counts a sheet whose submit was turned down as not submitted, never as sent (audit A20)', async () => {
    outbox.set('a', waits('a'));
    refused = '/api/records/a/submit';
    await syncAll();
    expect(await waiting()).toEqual({ changes: 0, photos: 0, notSent: 1, removed: [] });
  });

  it('keeps to read, and stops sending, changes for a sheet the professor took off (review of A8)', async () => {
    outbox.set('a', waits('a'));
    gone = 'a';
    await syncAll();
    expect(outbox.get('a')).toMatchObject({
      refused: { patch: { pax: 6 }, lines: [], removed: true },
    });
    expect(outbox.get('a')?.patch).toBeUndefined();
    expect(outbox.get('a')?.submit).toBeUndefined();
    expect(await waiting()).toEqual({ changes: 0, photos: 0, notSent: 0, removed: ['a'] });
    calls.length = 0;
    await syncAll();
    expect(calls).toEqual([]);
    // Read: it goes, with a photo of it that could not go.
    photos.set('p', {
      clientId: 'p',
      recordId: 'a',
      blob: new Blob(),
      credit: '',
      capturedAt: '',
      problem: 'Not found',
    });
    const kept = outbox.get('a');
    if (kept) await dismissRefused(kept);
    expect([outbox.size, photos.size]).toEqual([0, 0]);
  });
  it('keeps trying when the server does not know the college, which says nothing of the sheet', async () => {
    outbox.set('a', waits('a'));
    conflict = { path: '/api/records/a', code: 'unknown_host', status: 404 };
    await syncAll();
    expect(outbox.get('a')).toEqual(waits('a'));
  });
});
