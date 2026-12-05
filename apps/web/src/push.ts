// Notifications on this phone (J10.2, J10.4, ADR-0019). The browser asks for permission only after
// a tap. An iPhone takes push only in the app added to the Home Screen, so the app says so first.
// The inbox has every announcement whatever is chosen here.
import { fromBase64url } from '@praxis/shared';
import { apiJson } from './api.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}
declare global {
  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
  }
}

export type PushState = 'unsupported' | 'install-first' | 'blocked' | 'off' | 'on';

const ios = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const installed = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  Reflect.get(navigator, 'standalone') === true;

async function subscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export async function pushState(): Promise<PushState> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return ios() && !installed() ? 'install-first' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && (await subscription()) ? 'on' : 'off';
}

// Who turned notifications on in this browser: only they keep them (J10.4: a tap of their own).
const OWNER = 'praxis-push-owner';

async function save(sub: PushSubscription): Promise<void> {
  const { endpoint, keys } = sub.toJSON();
  await apiJson('/api/push/subscriptions', 'POST', {
    endpoint,
    keys: { p256dh: keys?.p256dh, auth: keys?.auth },
  });
}

/** Asks for permission and subscribes this browser. Call it from a tap only (J10.4). */
export async function turnOnPush(publicKey: string, userId: string): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  const registration = await navigator.serviceWorker.ready;
  const sub =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: fromBase64url(publicKey),
    }));
  await save(sub);
  localStorage.setItem(OWNER, userId);
  return 'on';
}

/** Off on this phone: the server forgets it, then the browser does. Also on signing out. */
export async function turnOffPush(): Promise<void> {
  const sub = 'serviceWorker' in navigator ? await subscription() : null;
  if (!sub) return;
  try {
    await apiJson('/api/push/subscriptions/remove', 'POST', { endpoint: sub.endpoint });
  } finally {
    // Whatever the server said: the push service then answers "gone" and the worker drops it.
    localStorage.removeItem(OWNER);
    await sub.unsubscribe();
  }
}

let keptFor: string | undefined;
/**
 * Once a page load per person. For the person who turned it on: the push service may have renewed the
 * subscription, or their sign-in is new. For anyone else (the phone changed hands without the
 * last person signing out here): it is turned off, never carried over without their own tap.
 */
export async function keepPushInStep(userId: string): Promise<void> {
  if (keptFor === userId) return;
  keptFor = userId;
  if ((await pushState()) !== 'on') return;
  if (localStorage.getItem(OWNER) !== userId) {
    await turnOffPush();
    return;
  }
  const sub = await subscription();
  if (sub) await save(sub);
}

// Android and desktop Chrome offer installing the app; the offer is kept for the inbox's button.
let installOffer: BeforeInstallPromptEvent | undefined;
export function listenForInstallOffer(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installOffer = event;
  });
}
export const canInstall = (): boolean => installOffer !== undefined;
export async function install(): Promise<void> {
  const offer = installOffer;
  installOffer = undefined;
  await offer?.prompt();
}
