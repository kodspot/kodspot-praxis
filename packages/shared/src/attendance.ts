// The rotating attendance code (J6.1 to J6.3, SPEC D15). The professor's screen makes a new code every
// 5 seconds from the window's secret; the server makes the same code from its own clock and accepts
// the current step and the one before, so a photo of the code is useless after 10 seconds. The QR
// carries the window, the step and an HMAC tag; the typed form is 6 digits of the same HMAC, for a
// student whose camera cannot read the screen. Web Crypto, so the browser and Node share it.

export const STEP_SECONDS = 5;
/** Steps accepted: the current one and the one before (J6.3: at most 10 seconds old). */
export const STEPS_ACCEPTED = 2;

export const stepAt = (ms: number, stepSeconds = STEP_SECONDS) =>
  Math.floor(ms / (stepSeconds * 1000));

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  const plain = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = new Uint8Array(new ArrayBuffer(plain.length));
  for (let i = 0; i < plain.length; i++) bytes[i] = plain.charCodeAt(i);
  return bytes;
}

async function hmac(secret: Uint8Array<ArrayBuffer>, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

export interface AttendanceCode {
  /** What the QR code carries: "<window id>.<step>.<tag>". */
  qr: string;
  /** Six digits of the same code, to type. */
  typed: string;
}

/** The code of one window at one step. */
export async function attendanceCode(
  secret: Uint8Array<ArrayBuffer>,
  windowId: string,
  step: number,
): Promise<AttendanceCode> {
  const mac = await hmac(secret, `${windowId}.${step}`);
  // Dynamic truncation, as in TOTP (RFC 4226), for the typed form.
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const number =
    (((mac[offset] ?? 0) & 0x7f) << 24) |
    ((mac[offset + 1] ?? 0) << 16) |
    ((mac[offset + 2] ?? 0) << 8) |
    (mac[offset + 3] ?? 0);
  return {
    qr: `${windowId}.${step}.${base64url(mac.subarray(0, 12))}`,
    typed: String(number % 1_000_000).padStart(6, '0'),
  };
}

/** The parts of a scanned QR code, or null when it is not one of ours. */
export function parseQr(text: string): { windowId: string; step: number; tag: string } | null {
  const match =
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(\d{1,12})\.([A-Za-z0-9_-]{16})$/.exec(
      text.trim(),
    );
  if (!match?.[1] || !match[2] || !match[3]) return null;
  return { windowId: match[1], step: Number(match[2]), tag: match[3] };
}

/**
 * A lab poster's code (ADR-0027) from what a scan read: the poster's address
 * (https://<college>/scan/<code>) or the code alone. Null for anything else.
 */
export function parsePoster(text: string): string | null {
  const match = /(?:^|\/scan\/)([A-Za-z0-9_-]{22})(?:[?#].*)?$/.exec(text.trim());
  return match?.[1] ?? null;
}

/** Equal strings in a time that does not depend on where they differ. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Whether a scanned or typed code is this window's code now, by the server's clock: the current step
 * or the one before (J6.3). A code from another window or an older step is refused.
 */
export async function codeMatches(
  given: string,
  secret: Uint8Array<ArrayBuffer>,
  windowId: string,
  now: number,
  stepSeconds = STEP_SECONDS,
): Promise<boolean> {
  const current = stepAt(now, stepSeconds);
  const parsed = parseQr(given);
  if (parsed && parsed.windowId !== windowId) return false;
  for (let back = 0; back < STEPS_ACCEPTED; back++) {
    const step = current - back;
    if (parsed && parsed.step !== step) continue;
    const code = await attendanceCode(secret, windowId, step);
    if (parsed ? same(parsed.tag, code.qr.split('.')[2] ?? '') : same(given.trim(), code.typed))
      return true;
  }
  return false;
}
