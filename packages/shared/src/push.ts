// The browsers' own push services (ADR-0019). The API accepts a subscription only at one of these,
// and the worker sends only to these, so a user can never point our server at an address of their
// choosing (SECURITY.md section 7: SSRF).
const PUSH_HOSTS: readonly string[] = [
  'fcm.googleapis.com', // Chrome, Android, Samsung Internet, Opera
  'updates.push.services.mozilla.com', // Firefox
  'web.push.apple.com', // Safari, iPhone
];
const PUSH_HOST_SUFFIXES: readonly string[] = ['.notify.windows.com']; // Edge

/** A push endpoint we will send to: https, the default port, no credentials, a known service. */
export function isPushEndpoint(endpoint: string): boolean {
  if (!endpoint.startsWith('https://')) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.port !== '' || url.username !== '' || url.password !== '') return false;
  return (
    PUSH_HOSTS.includes(url.hostname) ||
    PUSH_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))
  );
}
