import { describe, expect, it } from 'vitest';
import { isPushEndpoint } from './push.ts';

describe('isPushEndpoint (ADR-0019)', () => {
  it('takes the browsers’ own push services', () => {
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/abc:def',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
      'https://web.push.apple.com/QGuQyavXutnMH',
      'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB',
    ])
      expect(isPushEndpoint(endpoint)).toBe(true);
  });

  it('refuses any other address, however it is dressed up', () => {
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/x',
      'HTTPS://fcm.googleapis.com/fcm/send/x',
      'https://fcm.googleapis.com:8443/fcm/send/x',
      'https://user:pw@fcm.googleapis.com/fcm/send/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evilnotify.windows.com.example/x',
      'https://notify.windows.com/x',
      'https://127.0.0.1/push',
      'https://169.254.169.254/latest',
      'https://localhost/push',
      'not a url',
    ])
      expect(isPushEndpoint(endpoint)).toBe(false);
  });
});
