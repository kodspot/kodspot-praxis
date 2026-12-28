// App-shell service worker (ADR-0004). Hand-written: Workbox was dropped on 4 Dec 2026 when its
// build tool pulled in a dependency that failed the supply-chain trust check.
// The shell (HTML, scripts, styles, fonts) is cached so the app opens offline. The API is never
// cached here: offline data lives in IndexedDB, written by the app itself.
const BUILD = new URL(self.location.href).searchParams.get('v') || 'dev';
const SHELL = 'shell-' + BUILD;
// The grammar checker's WebAssembly: fetched the first time a student asks for a check, then kept
// across releases (its file name changes only with a new checker version).
const GRAMMAR = 'grammar';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const response = await fetch('/precache.json?v=' + BUILD, { cache: 'no-store' });
      const { assets } = await response.json();
      const cache = await caches.open(SHELL);
      // theme.js is not in the bundle's list: without it the app would flash the default look.
      await cache.addAll(['/', '/theme.js', ...assets]);
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // The release before stays: a tab still open on it may not have loaded every screen yet.
      // caches.keys() lists the oldest first.
      const old = (await caches.keys()).filter((k) => k.startsWith('shell-') && k !== SHELL);
      for (const key of old.slice(0, -1)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

// An announcement's push (J10.2, ADR-0019): the payload is its title and where to go, nothing more.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Not ours, or damaged: still say there is something new rather than nothing.
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'New announcement';
  const link = typeof data.link === 'string' && data.link.startsWith('/') ? data.link : '/inbox';
  event.waitUntil(
    self.registration.showNotification(title, { icon: '/api/icon/icon-192.png', data: { link } }),
  );
});

// A tap on it opens the app at its link, in a window already open if there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/inbox';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          await client.focus();
          if ('navigate' in client) await client.navigate(link);
          return;
        }
      }
      await self.clients.openWindow(link);
    })(),
  );
});

// The page of the same release asks for this once this worker is installed (src/release.ts), so the
// shell kept for offline is the release in use.
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (url.pathname.endsWith('.wasm')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(GRAMMAR);
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      })(),
    );
    return;
  }
  if (request.mode === 'navigate') {
    // Network first, so a new release shows at once; the cached shell when offline.
    event.respondWith(
      fetch(request).catch(
        async () => (await (await caches.open(SHELL)).match('/')) || Response.error(),
      ),
    );
    return;
  }
  // This release's files first: theme.js has the same name in every release.
  event.respondWith(
    (async () =>
      (await (await caches.open(SHELL)).match(request)) ||
      (await caches.match(request)) ||
      fetch(request))(),
  );
});
