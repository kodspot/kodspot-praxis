// Saving a file the API serves (a data bundle, a lab's poster). A refusal comes back as an
// ApiError, so the re-check sheet can ask for a passkey or code and try again (a plain link cannot).
import { ApiError, SIGNED_OUT } from './api.ts';

export async function saveFile(url: string, name: string, notSaved: string): Promise<void> {
  const response = await fetch(url);
  // Signed out meanwhile: the app shows the sign-in screen, as for any other call (api.ts).
  if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    const field = (key: string) => {
      const value: unknown = Reflect.get(Object(body), key);
      return typeof value === 'string' ? value : undefined;
    };
    throw new ApiError(response.status, field('error') ?? 'error', field('message') ?? notSaved);
  }
  const href = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.click();
  // Not at once: Safari and every iOS browser may start the download after the click returns
  // (as on the share screen).
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
