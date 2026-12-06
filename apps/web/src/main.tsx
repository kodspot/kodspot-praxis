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
import { auth } from './auth-client.ts';
import { router } from './router.tsx';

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

// A call answered 401: the session is gone, so ask again who is signed in (J12.1).
window.addEventListener(
  SIGNED_OUT,
  () => void queryClient.invalidateQueries({ queryKey: ['bootstrap'] }),
);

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

// Loaded apart from the first screen (its size budget); in time for the install offer.
void import('./push.ts').then((push) => push.listenForInstallOffer());
// The auth library too: once the page has loaded, before anyone taps "Sign in" (auth-client.ts).
window.addEventListener('load', () => void auth().catch(() => undefined), { once: true });
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(`/sw.js?v=${PRAXIS_BUILD_ID}`);
}
