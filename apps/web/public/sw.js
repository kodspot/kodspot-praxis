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
      await cache.addAll(['/', ...assets]);
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('shell-') && key !== SHELL) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

// The page asks for this when the person accepts "update now".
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
      fetch(request).catch(async () => (await caches.match('/')) || Response.error()),
    );
    return;
  }
  event.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
});
