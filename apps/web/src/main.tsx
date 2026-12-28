import '@fontsource-variable/bricolage-grotesque/wght.css';
import '@fontsource-variable/fraunces/wght.css';
import '@fontsource-variable/instrument-sans/wght.css';
import '@fontsource-variable/manrope/wght.css';
import '@praxis/ui/styles.css';
import { MotionProvider } from '@praxis/ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, SIGNED_OUT } from './api.ts';
import { auth, sessionTabs } from './auth-client.ts';
import { router } from './router.tsx';
import { listenForInstallOffer } from './install.ts';
import { applyLook, savedLook } from './themes.ts';

// Set by Vite at build time (vite.config.ts), so each release gets a new service-worker cache.
declare const PRAXIS_BUILD_ID: string;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // A refusal or a missing record will not change on a retry: show it at once.
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 3,
    },
  },
});

// When the person changes (sign-out, a session ended elsewhere, another person signing in), every
// answer kept in memory but "who is signed in" goes: the next person at a shared computer never
// sees the last one's screens, even while their own load (ASVS V14.3.1).
let person: unknown;
queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.query.queryKey[0] !== 'bootstrap') return;
  const data: unknown = event.query.state.data;
  if (data === undefined) return;
  const now: unknown = Reflect.get(Object(Reflect.get(Object(data), 'user')), 'id') ?? null;
  if (person !== undefined && person !== now)
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'bootstrap' });
  person = now;
});

// A call answered 401: the session is gone, so ask again who is signed in (J12.1). The same when
// the person signed out in another tab of the app (audit A84).
const askWhoIsSignedIn = () => void queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
window.addEventListener(SIGNED_OUT, askWhoIsSignedIn);
sessionTabs.addEventListener('message', askWhoIsSignedIn);

// public/theme.js drew this look before the first paint. Again here, in case that file is missing
// or older than this one (offline, or an old service worker), and to follow the device's light or
// dark setting from now on.
const look = savedLook();
applyLook(look.theme, look.mode);

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionProvider>
        <RouterProvider router={router} />
      </MotionProvider>
    </QueryClientProvider>
  </StrictMode>,
);

// At once: Chrome's install offer can come before anything else has loaded, and only once.
listenForInstallOffer();
// The auth library too: once the page has loaded, before anyone taps "Sign in" (auth-client.ts).
window.addEventListener('load', () => void auth().catch(() => undefined), { once: true });
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(`/sw.js?v=${PRAXIS_BUILD_ID}`);
}
