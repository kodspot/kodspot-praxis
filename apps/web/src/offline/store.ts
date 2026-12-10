// What the app keeps on the device (ADR-0004): the last server copy of what a student needs
// offline, the changes waiting to be sent, and photos waiting to upload. IndexedDB, per college
// (each college has its own host). Cleared when the person signs out or someone else signs in.

const NAME = 'praxis-offline';
const VERSION = 1;
export type StoreName = 'cache' | 'outbox' | 'photos';
const STORES: StoreName[] = ['cache', 'outbox', 'photos'];

let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.addEventListener('upgradeneeded', () => {
      for (const store of STORES)
        if (!request.result.objectStoreNames.contains(store))
          request.result.createObjectStore(store);
    });
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () =>
      reject(request.error ?? new Error('IndexedDB did not open')),
    );
  });
  return opening;
}

async function run<T>(
  store: StoreName,
  mode: IDBTransactionMode,
  work: (objects: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = work(transaction.objectStore(store));
    // Done only at "complete": a full device takes the write and refuses it as it commits, after
    // the request has said "success".
    transaction.addEventListener('complete', () => resolve(request.result));
    transaction.addEventListener('abort', () =>
      reject(transaction.error ?? request.error ?? new Error('IndexedDB request failed')),
    );
  });
}

const listeners = new Set<() => void>();
/** Told whenever the waiting changes or photos change, for the sync chip. */
export function onChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const changed = (store: StoreName) => {
  if (store !== 'cache') for (const listener of listeners) listener();
};

export async function read<T>(store: StoreName, key: string): Promise<T | undefined> {
  const value: unknown = await run(store, 'readonly', (objects) => objects.get(key));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- one writer per store and key shape
  return value === undefined ? undefined : (value as T);
}

export async function write(store: StoreName, key: string, value: unknown): Promise<void> {
  await run(store, 'readwrite', (objects) => objects.put(value, key));
  changed(store);
}

export async function remove(store: StoreName, key: string): Promise<void> {
  await run(store, 'readwrite', (objects) => objects.delete(key));
  changed(store);
}

export async function readAll<T>(store: StoreName): Promise<T[]> {
  const values: unknown[] = await run(store, 'readonly', (objects) => objects.getAll());
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- one writer per store and key shape
  return values as T[];
}

/** Empties the stores: all of them on sign-out, only the copies when a session has ended. */
export async function clearAll(stores: readonly StoreName[] = STORES): Promise<void> {
  for (const store of stores) await run(store, 'readwrite', (objects) => objects.clear());
  for (const listener of listeners) listener();
}

const OWNER = 'praxis-device-owner';

/**
 * The device holds one person's work at a time (PRIVACY.md section 8): someone else signing in on
 * it starts from nothing. The same person back after a session ended finds their waiting work.
 */
export async function claimDevice(userId: string): Promise<void> {
  if (localStorage.getItem(OWNER) === userId) return;
  await clearAll();
  localStorage.setItem(OWNER, userId);
}

/** Signed out on purpose: everything goes, and the device belongs to no one. */
export async function releaseDevice(): Promise<void> {
  localStorage.removeItem(OWNER);
  await clearAll();
}
