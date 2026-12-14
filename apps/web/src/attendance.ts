// The phone side of attendance (J6, SPEC D15). The student's key is made here with Web Crypto and can
// never be read out: the browser keeps the private half as a key object in IndexedDB, and only its
// signature leaves the phone. It lives in its own small store, which signing out does not clear,
// so the same student signing in again on their phone needs no new set-up.
// The scanner uses the phone's own QR reader where there is one, and ZXing (WebAssembly, served from
// this site, never a CDN) on phones without it, such as iPhones.
import { prepareZXingModule, BarcodeDetector as Ponyfill } from 'barcode-detector/ponyfill';
import zxingReader from 'zxing-wasm/reader/zxing_reader.wasm?url';

const DB = 'praxis-device';
const STORE = 'keys';
const KEY = 'attendance';

export interface DeviceKey {
  privateKey: CryptoKey;
  publicKey: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  thumbprint: string;
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.addEventListener('upgradeneeded', () => request.result.createObjectStore(STORE));
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error ?? new Error('IndexedDB')));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const request = work(db.transaction(STORE, mode).objectStore(STORE));
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error ?? new Error('IndexedDB')));
  });
}

const base64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

function isDeviceKey(value: unknown): value is DeviceKey {
  return (
    !!value &&
    typeof value === 'object' &&
    'privateKey' in value &&
    value.privateKey instanceof CryptoKey &&
    'thumbprint' in value &&
    typeof value.thumbprint === 'string'
  );
}

/** This phone's key, if it has one. */
export async function deviceKey(): Promise<DeviceKey | undefined> {
  const stored: unknown = await run('readonly', (store) => store.get(KEY)).catch(() => undefined);
  return isDeviceKey(stored) ? stored : undefined;
}

/** Makes this phone's key: the private half cannot be exported, by anyone. */
export async function makeDeviceKey(): Promise<DeviceKey> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKey = { kty: 'EC' as const, crv: 'P-256' as const, x: jwk.x ?? '', y: jwk.y ?? '' };
  // RFC 7638, as the server computes it.
  const thumbprint = base64url(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(
        JSON.stringify({ crv: 'P-256', kty: 'EC', x: publicKey.x, y: publicKey.y }),
      ),
    ),
  );
  const key = { privateKey: pair.privateKey, publicKey, thumbprint };
  await run('readwrite', (store) => store.put(key, KEY));
  return key;
}

/** Signs a scan with this phone's key. */
/** Signs a scan at a moment: the phone's own, or for a lab's poster one the server gave (ADR-0027). */
export async function signScan(key: DeviceKey, code: string, at?: number) {
  const signedAt = at ?? Date.now();
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key.privateKey,
    new TextEncoder().encode(`${code}|${signedAt}`),
  );
  return { signature: base64url(signature), signedAt };
}

interface Detector {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
}

let detector: Promise<Detector> | undefined;
/** The phone's own QR reader where there is one, otherwise ZXing from this site. */
function qrDetector(): Promise<Detector> {
  detector ??= (async () => {
    const native: unknown = Reflect.get(globalThis, 'BarcodeDetector');
    const supported: unknown =
      typeof native === 'function' ? Reflect.get(native, 'getSupportedFormats') : undefined;
    if (typeof native === 'function' && typeof supported === 'function') {
      const formats: unknown = await Reflect.apply(supported, native, []);
      if (Array.isArray(formats) && formats.includes('qr_code'))
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the platform's own class, by the spec
        return new (native as new (o: { formats: string[] }) => Detector)({ formats: ['qr_code'] });
    }
    prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith('.wasm') ? zxingReader : prefix + path,
      },
    });
    return new Ponyfill({ formats: ['qr_code'] });
  })();
  return detector;
}

/** Reads QR codes from the camera until one is found or the scan is stopped. */
export async function readCode(video: HTMLVideoElement, signal: AbortSignal): Promise<string> {
  const reader = await qrDetector();
  while (!signal.aborted) {
    if (video.readyState >= 2) {
      const [found] = await reader.detect(video).catch(() => []);
      if (found?.rawValue) return found.rawValue;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new DOMException('Stopped', 'AbortError');
}
