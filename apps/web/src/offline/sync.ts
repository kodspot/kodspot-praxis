// Working without network (J5.6, ADR-0004). Reads fall back to the last copy on the device; changes
// wait on the device and are sent when the network is back, in order: the header, the ingredient
// table, photos, then a submit. Every send can be repeated safely: saves carry the whole state, new
// lines and photos carry ids made on the device, and a submit already done counts as done. A record
// has one sender at a time, across tabs (Web Locks), and the sender reads what waits only once it
// holds the lock, so an older copy never overtakes a newer one.
import { ApiError, apiJson } from '../api.ts';
import { read, readAll, remove, write } from './store.ts';

/** No answer at all, as opposed to the server answering no. */
export const isNetworkError = (error: unknown): boolean =>
  error instanceof TypeError || !navigator.onLine;

/**
 * A query that answers from the device when there is no network, if it has a copy. keepIf says
 * which answers are worth keeping for offline use.
 */
export function offlineFirst<T>(
  queryKey: readonly unknown[],
  path: string,
  keepIf: (data: T) => boolean = () => true,
) {
  return {
    queryKey,
    networkMode: 'always' as const,
    queryFn: async (): Promise<T> => {
      try {
        const data = await apiJson<T>(path);
        // An answer not worth keeping also drops an older copy: after a session ends, the phone
        // no longer opens as the person who was signed in.
        if (keepIf(data)) void keep(path, data);
        else void remove('cache', path).catch(() => undefined);
        return data;
      } catch (error) {
        if (isNetworkError(error)) {
          const saved = await read<T>('cache', path).catch(() => undefined);
          if (saved !== undefined) return saved;
        }
        throw error;
      }
    },
  };
}

/** Keeps the latest server copy of something for offline use. A full device only loses copies. */
export function keep(path: string, data: unknown): Promise<void> {
  return write('cache', path, data).catch(() => undefined);
}

/** A record's changes waiting to be sent: the requests themselves, ready to replay. */
export interface Pending {
  recordId: string;
  patch?: Record<string, unknown>;
  lines?: { lines: unknown[]; knownIds: string[] };
  submit?: boolean;
  /** When the sheet the submit was asked on was last returned (null: never). The server refuses the
   * submit if the sheet came back since (audit A21). Absent from an entry made before it. */
  returnedAt?: string | null;
  /** The server refused them (the record was submitted elsewhere, or taken off by a professor:
   * `removed`): kept to read (rule 7). */
  refused?: { patch?: Record<string, unknown>; lines?: unknown[]; at: string; removed?: true };
  /** The server turned the changes or the submit down: shown in the editor. */
  problem?: string;
}

/** A photo prepared on the device and waiting to upload. */
export interface PendingPhoto {
  clientId: string;
  recordId: string;
  blob: Blob;
  credit: string;
  capturedAt: string;
  /** Turned down by the server (window closed, limit reached): shown, not retried. */
  problem?: string;
}

export const pendingFor = (recordId: string) => read<Pending>('outbox', recordId);

export async function savePending(entry: Pending): Promise<void> {
  const empty = !entry.patch && !entry.lines && !entry.submit && !entry.refused && !entry.problem;
  await (empty ? remove('outbox', entry.recordId) : write('outbox', entry.recordId, entry));
}

export async function pendingPhotos(recordId: string): Promise<PendingPhoto[]> {
  return (await readAll<PendingPhoto>('photos')).filter((p) => p.recordId === recordId);
}

/**
 * What waits, for the chip: changes and photos still to send, sheets whose submit the server
 * turned down, so a student never takes one for submitted (audit A20), and sheets taken off by a
 * professor whose changes are kept here to read (review of A8). Online, what the open
 * sheet saves by itself is not counted: it says so there, and a banner coming and going with each
 * save moved the page under the student's finger (28 Dec 2026). Its submit always is.
 */
export async function waiting(): Promise<{
  changes: number;
  photos: number;
  notSent: number;
  removed: string[];
}> {
  const [entries, photos] = await Promise.all([
    readAll<Pending>('outbox'),
    readAll<PendingPhoto>('photos'),
  ]);
  const savesItself = navigator.onLine ? active : null;
  return {
    changes: entries.filter((e) => e.submit || (e.recordId !== savesItself && (e.patch || e.lines)))
      .length,
    photos: photos.filter((p) => p.recordId !== savesItself && !p.problem).length,
    notSent: entries.filter((e) => e.problem).length,
    removed: entries.filter((e) => e.refused?.removed).map((e) => e.recordId),
  };
}

/** The student has read what could not be applied: it goes, with photos of a sheet taken off. */
export async function dismissRefused(entry: Pending): Promise<void> {
  if (entry.refused?.removed)
    for (const photo of await pendingPhotos(entry.recordId)) await remove('photos', photo.clientId);
  await savePending({ ...entry, refused: undefined });
}

/** Anything on the device that signing out would lose, sent or not. */
export async function anythingKept(): Promise<boolean> {
  const [entries, photos] = await Promise.all([readAll('outbox'), readAll('photos')]);
  return entries.length + photos.length > 0;
}

/** Runs work as the only sender for a record, in this tab and every other. */
export function oneAtATime<T>(recordId: string, work: () => Promise<T>): Promise<T> {
  return navigator.locks.request(`record:${recordId}`, work);
}

/** SHA-256 of text, in hex: how a save names text it sent in a try it never heard back from. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A header patch that went unanswered: its texts are this device's own if the server has them. */
export async function sentBefore(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const hashes: Record<string, string> = {};
  for (const key of ['method', 'notes']) {
    const text = patch[key];
    if (typeof text === 'string') hashes[key] = await sha256Hex(text);
  }
  if (Object.keys(hashes).length === 0) return patch;
  const before: unknown = patch.sentBefore;
  return {
    ...patch,
    sentBefore: { ...(before && typeof before === 'object' ? before : {}), ...hashes },
  };
}

// What the server says no to for good: the photo is set aside with the reason. That includes a
// server without file storage (until Phase 0B), which would otherwise hold a submit back for ever.
// Anything else (signed out, too many tries, server trouble) is tried again later.
const FINAL = new Set([400, 404, 409, 413, 415]);
const isFinal = (error: ApiError) =>
  (FINAL.has(error.status) && error.code !== 'unknown_host') ||
  error.code === 'storage_unavailable';

/** Sends one waiting photo. Call it holding the record's lock. */
async function sendPhoto(photo: PendingPhoto): Promise<void> {
  try {
    const asked = await apiJson<{
      mediaId: string;
      ready: boolean;
      upload: { url: string; contentType: string };
    }>(`/api/records/${photo.recordId}/photos`, 'POST', {
      byteSize: photo.blob.size,
      capturedAt: photo.capturedAt,
      clientId: photo.clientId,
      ...(photo.credit ? { credit: photo.credit } : {}),
    });
    if (!asked.ready) {
      const sent = await fetch(asked.upload.url, {
        method: 'PUT',
        headers: { 'content-type': asked.upload.contentType },
        body: photo.blob,
      });
      if (!sent.ok) throw new ApiError(sent.status, 'upload_failed', 'The photo did not upload.');
      await apiJson(`/api/media/${photo.clientId}/uploaded`, 'POST');
    }
    await remove('photos', photo.clientId);
  } catch (error) {
    if (error instanceof ApiError && isFinal(error)) {
      // A phone with no room cannot note why: the photo is asked about again next time, and what
      // comes after it still goes.
      await write('photos', photo.clientId, { ...photo, problem: error.message }).catch(
        () => undefined,
      );
      return;
    }
    throw error;
  }
}

/** Sends a record's waiting photos. Returns how many still wait (not counting ones turned down). */
export function sendPhotos(recordId: string): Promise<number> {
  return oneAtATime(recordId, async () => {
    try {
      for (const photo of await pendingPhotos(recordId)) if (!photo.problem) await sendPhoto(photo);
    } catch (error) {
      if (!(isNetworkError(error) || error instanceof ApiError)) throw error;
    }
    return (await pendingPhotos(recordId)).filter((p) => !p.problem).length;
  });
}

let active: string | null = null;
/** The record open in the editor saves itself; the rest are sent from here. */
export function setActive(recordId: string | null): void {
  active = recordId;
}

const STEPS = ['patch', 'lines', 'submit'] as const;
type Step = (typeof STEPS)[number];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Marks a step as sent. The editor writes to the outbox without the lock, so the step is cleared
 * only if it is still the one sent; a newer one written meanwhile stays, and goes next. A phone
 * with no room may refuse the note: the next steps still go (clearSent tidies up after the last).
 */
async function markSent(id: string, step: Step, value: unknown) {
  const now = await pendingFor(id);
  if (now && same(now[step], value))
    await savePending({ ...now, [step]: undefined }).catch(() => undefined);
}

/** Every step went: drops the entry if nothing newer came. A delete works on a full phone too. */
async function clearSent(id: string, sent: Pending) {
  const now = await pendingFor(id);
  if (!now || now.refused || now.problem) return;
  if (STEPS.every((step) => now[step] === undefined || same(now[step], sent[step])))
    await remove('outbox', id);
}

/** Replays what waits for one record, in order. Stops at the first answer that is not a yes. */
function syncRecord(id: string): Promise<void> {
  return oneAtATime(id, async () => {
    const entry: Pending = (await pendingFor(id)) ?? { recordId: id };
    try {
      if (entry.patch) {
        try {
          const saved = await apiJson(`/api/records/${id}`, 'PATCH', entry.patch);
          void keep(`/api/records/${id}`, saved);
        } catch (error) {
          // The server may have it: the next try says so, and its texts are not a conflict.
          const now = await pendingFor(id);
          if (isNetworkError(error) && now?.patch && same(now.patch, entry.patch))
            await savePending({ ...now, patch: await sentBefore(entry.patch) });
          throw error;
        }
        await markSent(id, 'patch', entry.patch);
      }
      if (entry.lines) {
        const saved = await apiJson(`/api/records/${id}/lines`, 'PUT', entry.lines);
        void keep(`/api/records/${id}`, saved);
        await markSent(id, 'lines', entry.lines);
      }
      for (const photo of await pendingPhotos(id)) if (!photo.problem) await sendPhoto(photo);
      if (entry.submit) {
        try {
          const done = await apiJson(
            `/api/records/${id}/submit`,
            'POST',
            entry.returnedAt === undefined ? undefined : { returnedAt: entry.returnedAt },
          );
          void keep(`/api/records/${id}`, done);
        } catch (error) {
          // Already submitted (the answer to an earlier try was lost): done. Returned since it was
          // asked for: not the student's word on the corrected sheet; the editor says so (audit A21).
          if (!(error instanceof ApiError && error.status === 409) || error.code === 'stale')
            throw error;
        }
        await markSent(id, 'submit', true);
      }
      await clearSent(id, entry);
    } catch (error) {
      if (isNetworkError(error)) return; // tried again when the network is back
      if (!(error instanceof ApiError)) throw error;
      const now = (await pendingFor(id)) ?? entry;
      const removed = error.status === 404 && error.code === 'not_found';
      if (error.code === 'locked' || removed) {
        // Submitted meanwhile, or the sheet was taken off by a professor (audit A8): these changes
        // cannot apply; kept for the student to read (rule 7), and no longer sent.
        await savePending({
          recordId: id,
          refused: {
            ...now.refused,
            ...(now.patch ? { patch: { ...now.refused?.patch, ...now.patch } } : {}),
            ...(now.lines ? { lines: now.lines.lines } : {}),
            at: new Date().toISOString(),
            ...(removed ? { removed: true as const } : {}),
          },
        });
        // No copy of it opens offline as if it could still be written.
        if (removed) await remove('cache', `/api/records/${id}`).catch(() => undefined);
        return;
      }
      // Turned down (something missing or wrong): the editor shows why; the submit waits for the
      // student to try again. Anything else (signed out, too many tries, server trouble): later.
      if (error.status === 400 || error.code === 'stale')
        await savePending({ ...now, submit: undefined, problem: error.message });
    }
  });
}

let running: Promise<void> | null = null;
/** Sends everything waiting, except for the record open in the editor. One run at a time. */
export function syncAll(): Promise<void> {
  if (!navigator.onLine) return Promise.resolve();
  running ??= (async () => {
    try {
      const [entries, photos] = await Promise.all([
        readAll<Pending>('outbox'),
        readAll<PendingPhoto>('photos'),
      ]);
      const ids = new Set([...entries.map((e) => e.recordId), ...photos.map((p) => p.recordId)]);
      // One record's trouble (a full phone cannot note why it was turned down) never holds back the
      // next; it stays here and is tried again.
      for (const id of ids) if (id !== active) await syncRecord(id).catch(() => undefined);
    } finally {
      running = null;
    }
  })();
  return running;
}
