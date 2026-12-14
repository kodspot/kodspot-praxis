import { describe, expect, it } from 'vitest';
import {
  attendanceCode,
  codeMatches,
  parsePoster,
  parseQr,
  STEP_SECONDS,
  stepAt,
} from './attendance.ts';

const secret = new Uint8Array(new ArrayBuffer(32)).fill(7);
const windowId = '0193a6b4-1c2d-7e3f-8a9b-0c1d2e3f4a5b';
const other = '0193a6b4-1c2d-7e3f-8a9b-0c1d2e3f4a5c';
const at = (seconds: number) => seconds * 1000;

describe('the rotating attendance code (J6.1 to J6.3)', () => {
  it('changes every 5 seconds and is the same on both sides', async () => {
    const a = await attendanceCode(secret, windowId, stepAt(at(1000)));
    const b = await attendanceCode(secret, windowId, stepAt(at(1004.9)));
    const c = await attendanceCode(secret, windowId, stepAt(at(1005)));
    expect(a).toEqual(b);
    expect(c.qr).not.toBe(a.qr);
    expect(a.typed).toMatch(/^\d{6}$/);
    expect(parseQr(a.qr)).toMatchObject({ windowId, step: stepAt(at(1000)) });
  });

  it('reads only a real window id from a QR code', () => {
    const rest = '.12345.AAAAAAAAAAAAAAAA';
    expect(parseQr(windowId + rest)?.windowId).toBe(windowId);
    for (const id of [
      '-'.repeat(36),
      '0193a6b41c2d7e3f8a9b0c1d2e3f4a5b----',
      windowId.toUpperCase(),
    ])
      expect(parseQr(id + rest)).toBeNull();
  });

  it('accepts the current step and the one before, at any point of a step', async () => {
    for (const offset of [0, 2.5, 4.999]) {
      const shown = at(2000 + offset);
      const code = await attendanceCode(secret, windowId, stepAt(shown));
      // Scanned at once, just across the next boundary, and up to the end of the next step.
      for (const later of [0, 0.01, STEP_SECONDS - offset - 0.001 + STEP_SECONDS - 0.001])
        expect(await codeMatches(code.qr, secret, windowId, shown + at(later))).toBe(true);
      expect(await codeMatches(code.typed, secret, windowId, shown + at(1))).toBe(true);
    }
  });

  it('refuses a code more than 10 seconds old, and a photo scanned 15 seconds later', async () => {
    const shown = at(3000);
    const code = await attendanceCode(secret, windowId, stepAt(shown));
    expect(await codeMatches(code.qr, secret, windowId, shown + at(10))).toBe(false);
    expect(await codeMatches(code.qr, secret, windowId, shown + at(15))).toBe(false);
    expect(await codeMatches(code.typed, secret, windowId, shown + at(15))).toBe(false);
  });

  it('refuses a code from the future, from another window, or made with another secret', async () => {
    const now = at(4000);
    const ahead = await attendanceCode(secret, windowId, stepAt(now) + 1);
    expect(await codeMatches(ahead.qr, secret, windowId, now)).toBe(false);
    const theirs = await attendanceCode(secret, other, stepAt(now));
    expect(await codeMatches(theirs.qr, secret, windowId, now)).toBe(false);
    const forged = await attendanceCode(
      new Uint8Array(new ArrayBuffer(32)).fill(8),
      windowId,
      stepAt(now),
    );
    expect(await codeMatches(forged.qr, secret, windowId, now)).toBe(false);
    expect(await codeMatches('not a code', secret, windowId, now)).toBe(false);
  });
});

describe('a lab poster’s code (ADR-0027)', () => {
  const code = 'Ab3dEf6hIj9kLm2nOp5qRs';
  it('is read from the poster’s address, or alone', () => {
    expect(parsePoster(`https://praxis-demo.kodspot.app/scan/${code}`)).toBe(code);
    expect(parsePoster(`http://demo.localhost:5173/scan/${code}?from=camera`)).toBe(code);
    expect(parsePoster(` ${code} `)).toBe(code);
  });
  it('is never a rotating code, six digits, or another address', () => {
    expect(parsePoster('123456')).toBeNull();
    expect(parsePoster('01a27301-2b6c-789c-a3c5-143cac4a2d9d.1234.abcdefghijklmnop')).toBeNull();
    expect(parsePoster(`https://example.com/other/${code}`)).toBeNull();
    expect(parsePoster(`${code}x`)).toBeNull();
  });
});
