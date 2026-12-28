// The auth library (Better Auth's client, with passkeys) is not part of the first load: main.tsx
// starts loading it once the page has loaded, so it is there before anyone taps "Sign in".
import type { AuthClient } from '@praxis/auth/client';

let loading: Promise<AuthClient> | undefined;

/** The auth client, loaded once; a failed load (offline, say) is tried again next time. */
export function auth(): Promise<AuthClient> {
  loading ??= import('@praxis/auth/client').then(
    (m) => m.authClient,
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/**
 * The app's other tabs on this device. A sign-out in one is said here, and the others ask again who
 * is signed in, so the next person at a shared computer finds none of the last one's screens open
 * in another tab (audit A84). The tab that posts does not hear its own message.
 */
export const sessionTabs = new BroadcastChannel('praxis.session');
