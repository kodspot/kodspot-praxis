// Sign-in and the forced first steps: new password, MFA set-up for staff, passkey re-check.
import { authClient } from '@praxis/auth/client';
import { Button, Heading, OtpField, PasswordField, TextField } from '@praxis/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Fingerprint, KeyRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { field } from '../api.ts';
import { AuthLayout } from '../brand.tsx';
import { t } from '../messages.ts';

export function useRefreshBootstrap() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
}

/**
 * Runs an auth call and shows what went wrong. The auth client throws when the network is down,
 * so without this a button would spin forever.
 */
export function useAuthAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(action: () => Promise<string | undefined | void>) {
    setBusy(true);
    setError(undefined);
    try {
      const failure = await action();
      if (failure) setError(failure);
    } catch {
      setError(t.app.offlineAction);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

function signInError(code: string | undefined): string {
  if (code === 'SIGN_IN_PAUSED') return t.signIn.paused;
  if (code === 'ACCOUNT_INACTIVE') return t.signIn.inactive;
  return t.signIn.failed;
}

/** What to say when a code or backup code is refused. */
export function codeError(failure: { code?: string | undefined; status?: number }): string {
  if (failure.code === 'CODES_PAUSED' || failure.code === 'ACCOUNT_TEMPORARILY_LOCKED')
    return t.signIn.codesPaused;
  if (failure.code && RESTART.has(failure.code)) return t.signIn.again;
  if (failure.code === 'INVALID_BACKUP_CODE') return t.signIn.backupFailed;
  // A 429 with no code of ours: the network as a whole sent too many requests.
  if (failure.status === 429) return t.signIn.busy;
  return t.signIn.codeFailed;
}

// The sign-in attempt behind the code step has ended: too many wrong codes, or 10 minutes passed.
const RESTART = new Set(['TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE', 'INVALID_TWO_FACTOR_COOKIE']);

/** A way out of a forced step: sign out, and the sign-in page comes back. */
export function SignOutButton() {
  const refresh = useRefreshBootstrap();
  const { busy, error, run } = useAuthAction();
  return (
    <div className="mt-6 flex flex-col items-center gap-2">
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <Button
        variant="ghost"
        loading={busy}
        onClick={() =>
          void run(async () => {
            await authClient.signOut();
            await refresh();
            return undefined;
          })
        }
      >
        {t.home.signOut}
      </Button>
    </div>
  );
}

/** For a lost phone: one of the backup codes shown when the authenticator app was set up. */
function BackupCode({ busy, onCode }: { busy: boolean; onCode: (code: string) => void }) {
  return (
    <details className="mt-6 rounded-md border border-border p-4">
      <summary className="cursor-pointer font-semibold">{t.signIn.useBackup}</summary>
      <form
        className="mt-4 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onCode(field(new FormData(event.currentTarget), 'backup').trim());
        }}
      >
        <TextField
          label={t.signIn.backupCode}
          name="backup"
          autoComplete="one-time-code"
          required
        />
        <Button type="submit" variant="secondary" loading={busy}>
          {t.signIn.backupSubmit}
        </Button>
      </form>
    </details>
  );
}

function ErrorText({ error }: { error: string | undefined }) {
  return error ? (
    <p role="alert" className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger">
      {error}
    </p>
  ) : null;
}

export function SignInScreen({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const [step, setStep] = useState<'password' | 'code'>('password');
  const { busy, error, run } = useAuthAction();

  function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    return run(async () => {
      const { data, error: failure } = await authClient.signIn.email({
        email: field(form, 'email'),
        password: field(form, 'password'),
      });
      if (failure) return signInError(failure.code);
      if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) return setStep('code');
      await refresh();
      return undefined;
    });
  }

  const onCode = (code: string) =>
    run(async () => {
      const { error: failure } = await authClient.twoFactor.verifyTotp({ code });
      if (failure?.code && RESTART.has(failure.code)) setStep('password');
      if (failure) return codeError(failure);
      await refresh();
      return undefined;
    });

  const onBackup = (code: string) =>
    run(async () => {
      const { error: failure } = await authClient.twoFactor.verifyBackupCode({ code });
      if (failure?.code && RESTART.has(failure.code)) setStep('password');
      if (failure) return codeError(failure);
      await refresh();
      return undefined;
    });

  const onPasskey = () =>
    run(async () => {
      const result = await authClient.signIn.passkey();
      if (result?.error) return t.signIn.passkeyFailed;
      await refresh();
      return undefined;
    });

  if (step === 'code') {
    return (
      <AuthLayout college={college}>
        <Heading level={2}>{t.signIn.codeTitle}</Heading>
        <p className="mb-6 mt-2 text-text-muted">{t.signIn.codeLead}</p>
        <OtpField label={t.signIn.code} error={error} onComplete={onCode} disabled={busy} />
        <BackupCode busy={busy} onCode={(code) => void onBackup(code)} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout college={college}>
      <Heading level={2}>{t.signIn.title}</Heading>
      <p className="mb-6 mt-2 text-text-muted">{t.signIn.lead}</p>
      <form onSubmit={onPassword} className="flex flex-col gap-4" noValidate>
        <TextField
          label={t.signIn.email}
          name="email"
          type="email"
          autoComplete="username webauthn"
          required
        />
        <PasswordField
          label={t.signIn.password}
          name="password"
          autoComplete="current-password"
          required
        />
        <ErrorText error={error} />
        <Button type="submit" size="lg" wide loading={busy}>
          {t.signIn.submit}
        </Button>
      </form>
      <div className="my-5 flex items-center gap-3 text-sm text-text-muted">
        <span className="h-px flex-1 bg-border" />
        {t.signIn.or}
        <span className="h-px flex-1 bg-border" />
      </div>
      <Button variant="secondary" size="lg" wide onClick={onPasskey} disabled={busy}>
        <Fingerprint aria-hidden className="size-5" />
        {t.signIn.passkey}
      </Button>
    </AuthLayout>
  );
}

function passwordError(code: string | undefined): string {
  if (code === 'PASSWORD_COMPROMISED') return t.password.breached;
  if (code === 'PASSWORD_UNCHANGED') return t.password.same;
  return t.password.failed;
}

export function ChangePasswordScreen({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const { busy, error, setError, run } = useAuthAction();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = field(form, 'next');
    if (next.length < 12) return setError(t.password.tooShort);
    if (next !== field(form, 'repeat')) return setError(t.password.mismatch);
    return run(async () => {
      const { error: failure } = await authClient.changePassword({
        currentPassword: field(form, 'current'),
        newPassword: next,
        revokeOtherSessions: true,
      });
      if (failure) return passwordError(failure.code);
      await refresh();
      return undefined;
    });
  }

  return (
    <AuthLayout college={college}>
      <span
        aria-hidden
        className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink"
      >
        <KeyRound className="size-6" />
      </span>
      <Heading level={2}>{t.password.title}</Heading>
      <p className="mb-6 mt-2 text-text-muted">{t.password.lead}</p>
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <PasswordField
          label={t.password.current}
          name="current"
          autoComplete="current-password"
          required
        />
        <PasswordField
          label={t.password.next}
          name="next"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
        />
        <PasswordField
          label={t.password.repeat}
          name="repeat"
          autoComplete="new-password"
          required
        />
        <ErrorText error={error} />
        <Button type="submit" size="lg" wide loading={busy}>
          {t.password.submit}
        </Button>
      </form>
      <SignOutButton />
    </AuthLayout>
  );
}

/** A staff session that has not checked its passkey or authenticator code yet. */
export function StepUpScreen({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const { busy, error, run } = useAuthAction();
  const withPasskey = () =>
    run(async () => {
      const result = await authClient.signIn.passkey();
      if (result?.error) return t.signIn.passkeyFailed;
      await refresh();
      return undefined;
    });
  const withBackup = (code: string) =>
    run(async () => {
      const { error: failure } = await authClient.twoFactor.verifyBackupCode({ code });
      if (failure) return codeError(failure);
      await refresh();
      return undefined;
    });
  const withCode = (code: string) =>
    run(async () => {
      const { error: failure } = await authClient.twoFactor.verifyTotp({ code });
      if (failure) return codeError(failure);
      await refresh();
      return undefined;
    });
  return (
    <AuthLayout college={college}>
      <Heading level={2}>{t.security.stepUpTitle}</Heading>
      <p className="mb-6 mt-2 text-text-muted">{t.security.stepUpLead}</p>
      <div className="flex flex-col gap-5">
        <ErrorText error={error} />
        <Button size="lg" wide onClick={withPasskey} disabled={busy}>
          <Fingerprint aria-hidden className="size-5" />
          {t.security.stepUp}
        </Button>
        <OtpField label={t.security.stepUpCode} onComplete={withCode} disabled={busy} />
      </div>
      <BackupCode busy={busy} onCode={(code) => void withBackup(code)} />
      <SignOutButton />
    </AuthLayout>
  );
}
