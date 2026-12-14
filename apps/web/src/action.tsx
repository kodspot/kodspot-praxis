// Running a change against the API from a screen: busy state, the server's message and field
// problems, the offline case, and the fresh passkey or code check that sensitive actions need
// (SECURITY.md section 2), after which the action runs again by itself.
import { Button, OtpField, Sheet } from '@praxis/ui';
import { Fingerprint } from 'lucide-react';
import { useState } from 'react';
import { auth } from './auth-client.ts';
import { ApiError } from './api.ts';
import { p } from './messages-people.ts';
import { t } from './messages.ts';
import { codeError, useAuthAction } from './screens/auth.tsx';

type Retry = () => Promise<void>;

export function useRecheck(lead: string = p.recheck.lead) {
  const [pending, setPending] = useState<Retry>();
  const { busy, error, run } = useAuthAction();
  const retry = async () => {
    const again = pending;
    setPending(undefined);
    await again?.();
  };
  const sheet = (
    <Sheet
      open={!!pending}
      onOpenChange={(open) => (open ? undefined : setPending(undefined))}
      title={p.recheck.title}
      description={lead}
    >
      <div className="flex flex-col gap-5">
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
          >
            {error}
          </p>
        ) : null}
        <Button
          size="lg"
          wide
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const result = await (await auth()).signIn.passkey();
              if (result?.error) return t.signIn.passkeyFailed;
              await retry();
              return undefined;
            })
          }
        >
          <Fingerprint aria-hidden className="size-5" />
          {p.recheck.passkey}
        </Button>
        <OtpField
          label={p.recheck.code}
          disabled={busy}
          onComplete={(code) =>
            void run(async () => {
              const { error: failure } = await (await auth()).twoFactor.verifyTotp({ code });
              if (failure) return codeError(failure);
              await retry();
              return undefined;
            })
          }
        />
      </div>
    </Sheet>
  );
  return { ask: (again: Retry) => setPending(() => again), sheet };
}

export function useAction(recheck?: { ask: (again: Retry) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [issues, setIssues] = useState<Record<string, string>>({});
  async function run(change: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError(undefined);
    setIssues({});
    try {
      await change();
    } catch (failure) {
      if (recheck && failure instanceof ApiError && failure.code === 'recent_check_required') {
        recheck.ask(() => run(change));
      } else if (failure instanceof ApiError) {
        setError(failure.message);
        setIssues(failure.issues);
      } else {
        setError(navigator.onLine ? t.app.unreachable : t.app.offlineAction);
      }
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, issues, run, setError, setIssues };
}

/** A success line above a form. */
export function Notice({ children }: { children: string | undefined }) {
  return children ? (
    <p className="rounded-md bg-success-soft px-4 py-3 text-sm font-medium text-success">
      {children}
    </p>
  ) : null;
}

/** What went wrong, read out by screen readers as it appears. */
export function Problem({ children }: { children: string | undefined }) {
  return children ? (
    <p role="alert" className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger">
      {children}
    </p>
  ) : null;
}
