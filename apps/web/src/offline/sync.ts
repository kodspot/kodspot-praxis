// Working without network (J5.6, ADR-0004). Reads fall back to the last copy on the device; changes
// wait on the device and are sent when the network is back, in order: the header, the ingredient
// table, photos, then a submit. Every send can be repeated safely: saves carry the whole state,
// photos carry an id made on the device, and a submit already done counts as done.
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
  /** The server refused them (the record was submitted elsewhere): kept to read (rule 7). */
  refused?: { method?: string; notes?: string; at: string };
  /** The server turned the submit down (something missing): shown in the editor. */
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

/** What waits, for the chip: changes and photos still to send. */
export async function waiting(): Promise<{ changes: number; photos: number }> {
  const [entries, photos] = await Promise.all([
    readAll<Pending>('outbox'),
    readAll<PendingPhoto>('photos'),
  ]);
  return {
    changes: entries.filter((e) => e.patch || e.lines || e.submit).length,
    photos: photos.filter((p) => !p.problem).length,
  };
}

/** Sends one waiting photo. A photo the server turns down stays, with the reason, until removed. */
export async function sendPhoto(photo: PendingPhoto): Promise<void> {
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
    if (isNetworkError(error)) throw error;
    if (error instanceof ApiError)
      await write('photos', photo.clientId, { ...photo, problem: error.message });
    else throw error;
  }
}

let active: string | null = null;
/** The record open in the editor saves itself; the rest are sent from here. */
export function setActive(recordId: string | null): void {
  active = recordId;
}

async function syncRecord(start: Pending): Promise<void> {
  let entry = start;
  const id = entry.recordId;
  try {
    if (entry.patch) {
      const saved = await apiJson(`/api/records/${id}`, 'PATCH', entry.patch);
      void keep(`/api/records/${id}`, saved);
      entry = { ...entry, patch: undefined };
      await savePending(entry);
    }
    if (entry.lines) {
      const saved = await apiJson(`/api/records/${id}/lines`, 'PUT', entry.lines);
      void keep(`/api/records/${id}`, saved);
      entry = { ...entry, lines: undefined };
      await savePending(entry);
    }
    for (const photo of await pendingPhotos(id)) if (!photo.problem) await sendPhoto(photo);
    if (entry.submit) {
      try {
        const done = await apiJson(`/api/records/${id}/submit`, 'POST');
        void keep(`/api/records/${id}`, done);
      } catch (error) {
        // Already submitted (the answer to an earlier try was lost): done.
        if (!(error instanceof ApiError && error.status === 409)) throw error;
      }
      entry = { ...entry, submit: undefined };
      await savePending(entry);
    }
  } catch (error) {
    if (isNetworkError(error)) return; // tried again when the network is back
    if (error instanceof ApiError && error.code === 'locked') {
      // Submitted meanwhile: these changes cannot apply; kept for the student to read (rule 7).
      const patch = entry.patch ?? {};
      await savePending({
        recordId: id,
        refused: {
          ...(typeof patch.method === 'string' ? { method: patch.method } : {}),
          ...(typeof patch.notes === 'string' ? { notes: patch.notes } : {}),
          at: new Date().toISOString(),
        },
      });
      return;
    }
    if (error instanceof ApiError) {
      await savePending({ ...entry, submit: undefined, problem: error.message });
      return;
    }
    throw error;
  }
}

let running: Promise<void> | null = null;
/** Sends everything waiting, except for the record open in the editor. One run at a time. */
export function syncAll(): Promise<void> {
  if (!navigator.onLine) return Promise.resolve();
  running ??= (async () => {
    try {
      for (const entry of await readAll<Pending>('outbox'))
        if (entry.recordId !== active) await syncRecord(entry);
      // Photos of records with no other change waiting.
      for (const photo of await readAll<PendingPhoto>('photos'))
        if (photo.recordId !== active && !photo.problem)
          await sendPhoto(photo).catch(() => undefined);
    } finally {
      running = null;
    }
  })();
  return running;
}
