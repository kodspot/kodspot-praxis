// Signing out (J5.7): what waits on the phone is sent first; if anything is still there, the person
// is told it will be deleted and decides. The device is emptied only once the server has ended the
// session, so a failed sign-out loses nothing. The warning is inline, not a dialog: this sits on
// screens of the first load, which stays within its size budget.
import { Button } from '@praxis/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { auth, sessionTabs } from './auth-client.ts';
import { t } from './messages.ts';
import { releaseDevice } from './offline/store.ts';
import { anythingKept, syncAll } from './offline/sync.ts';

export function SignOut() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState(false);
  const [error, setError] = useState<string>();

  async function signOut(anyway: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      if (!anyway) {
        await syncAll().catch(() => undefined);
        if (await anythingKept().catch(() => false)) {
          setWarn(true);
          return;
        }
      }
      // The next person on this phone must not get this person's notifications.
      await import('./push.ts').then((push) => push.turnOffPush()).catch(() => undefined);
      const { error: failed } = await (await auth()).signOut();
      if (failed) {
        setError(t.signOut.failed);
        return;
      }
      setWarn(false);
      // The app's other tabs on this device ask again who is signed in (audit A84). A channel's
      // postMessage takes no target origin; the rule is for window.postMessage.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      sessionTabs.postMessage('signed-out');
      await releaseDevice().catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    } catch {
      setError(t.app.offlineAction);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="ghost" loading={busy && !warn} onClick={() => void signOut(false)}>
        {t.home.signOut}
      </Button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {warn ? (
        <div role="alert" className="flex basis-full flex-col gap-2 text-sm">
          <p className="font-semibold">{t.signOut.title}</p>
          <p className="text-text-muted">{t.signOut.lead}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setWarn(false)}>{t.signOut.stay}</Button>
            <Button variant="danger" loading={busy} onClick={() => void signOut(true)}>
              {t.signOut.anyway}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
