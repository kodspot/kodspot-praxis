// Keeping an open app on the current release (audit A85). An installed app on a phone is resumed,
// not reloaded, so it could run an old release for days. Each build's number is in precache.json
// (vite.config.ts): when the server's differs, the app offers to update, and the reload brings the
// new release, since pages come from the network first (public/sw.js).
import { useSyncExternalStore } from 'react';

// Set by Vite at build time (vite.config.ts), so each release gets a new service-worker cache.
declare const PRAXIS_BUILD_ID: string;

let newer = false;
const listeners = new Set<() => void>();

async function compare(): Promise<void> {
  if (newer || document.visibilityState !== 'visible') return;
  // A file of the build, not the API: outside the rate limits a whole class shares (app.ts).
  const response = await fetch('/precache.json', { cache: 'no-store' });
  const build: unknown = Reflect.get(Object(await response.json()), 'build');
  if (typeof build !== 'string' || build === PRAXIS_BUILD_ID) return;
  newer = true;
  for (const listener of listeners) listener();
}

const check = () => void compare().catch(() => undefined);

/** Registers the service worker and watches for a newer release: on coming back to view, and hourly. */
export async function keepCurrent(): Promise<void> {
  document.addEventListener('visibilitychange', check);
  setInterval(check, 60 * 60_000);
  const registration = await navigator.serviceWorker.register(`/sw.js?v=${PRAXIS_BUILD_ID}`);
  // The worker of this page's own release takes over as soon as it is installed, so what is kept
  // for offline is the release in use, not the one before it.
  const activate = () => {
    const waiting = registration.waiting;
    // A service worker's postMessage takes no target origin; the rule is for window.postMessage.
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    if (waiting?.scriptURL.endsWith(`?v=${PRAXIS_BUILD_ID}`)) waiting.postMessage('skip-waiting');
  };
  const follow = (worker: ServiceWorker | null) =>
    worker?.addEventListener('statechange', activate);
  follow(registration.installing);
  registration.addEventListener('updatefound', () => follow(registration.installing));
  activate();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** True once the server has a release newer than the one this page runs. */
export const useNewRelease = (): boolean => useSyncExternalStore(subscribe, () => newer);
