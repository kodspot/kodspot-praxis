// Installing the app on a phone or laptop (Kishan, 9 Dec 2026). Chrome on Android and on laptops
// offers it with an event the page keeps for a tap of its own; an iPhone or iPad installs from
// Safari's Share menu, so the app shows the steps. Loaded with the first screen and listening at
// once: the offer can come before anything else has loaded, and a missed one does not come again.
import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}
declare global {
  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
  }
}

/** How this browser installs the app: its own prompt, Safari's steps, or not at all. */
export type InstallWay = 'prompt' | 'ios' | null;

let offer: BeforeInstallPromptEvent | undefined;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

export function listenForInstallOffer(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offer = event;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    offer = undefined;
    changed();
  });
}

export const isIos = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export const isInstalled = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches ||
  Reflect.get(navigator, 'standalone') === true;

export function installWay(): InstallWay {
  if (isInstalled()) return null;
  if (offer) return 'prompt';
  return isIos() ? 'ios' : null;
}

export const canInstall = (): boolean => offer !== undefined;

/** Shows the browser's own install dialog; the offer is used once. */
export async function install(): Promise<void> {
  const used = offer;
  offer = undefined;
  changed();
  await used?.prompt();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useInstallWay = (): InstallWay => useSyncExternalStore(subscribe, installWay);

// "Not now" lasts 14 days, separately on the sign-in page and in the app, so a tap on one does
// not hide the other.
const HIDE_MS = 14 * 24 * 60 * 60 * 1000;
const key = (place: string) => `praxis-install-hidden:${place}`;

// A browser that blocks site data throws on localStorage, or has none: "Not now" then lasts until
// the page reloads, and nothing breaks the sign-in page (review, 9 Dec 2026).
const hiddenHere = new Set<string>();

export function hiddenAt(place: string, now = Date.now()): boolean {
  if (hiddenHere.has(place)) return true;
  try {
    const at = Number(globalThis.localStorage?.getItem(key(place)) ?? 0);
    return now - at < HIDE_MS;
  } catch {
    return false;
  }
}

export function hide(place: string): void {
  hiddenHere.add(place);
  try {
    globalThis.localStorage?.setItem(key(place), String(Date.now()));
  } catch {
    // Kept in memory only.
  }
  changed();
}

export const useHidden = (place: string): boolean =>
  useSyncExternalStore(subscribe, () => hiddenAt(place));
