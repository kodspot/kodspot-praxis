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

function signInError(code: string | undefined): string {
  if (code === 'SIGN_IN_PAUSED') return t.signIn.paused;
  if (code === 'ACCOUNT_INACTIVE') return t.signIn.inactive;
  return t.signIn.failed;
}

export function SignInScreen({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    const { data, error: failure } = await authClient.signIn.email({
      email: field(form, 'email'),
      password: field(form, 'password'),
    });
    setBusy(false);
    if (failure) return setError(signInError(failure.code));
    if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) return setStep('code');
    await refresh();
  }

  async function onCode(code: string) {
    setBusy(true);
    setError(undefined);
    const { error: failure } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (failure) return setError(t.signIn.codeFailed);
    await refresh();
  }

  async function onPasskey() {
    setError(undefined);
    const result = await authClient.signIn.passkey();
    if (result?.error) return setError(t.signIn.passkeyFailed);
    await refresh();
  }

  if (step === 'code') {
    return (
      <AuthLayout college={college}>
        <Heading level={2}>{t.signIn.codeTitle}</Heading>
        <p className="mb-6 mt-2 text-text-muted">{t.signIn.codeLead}</p>
        <OtpField label={t.signIn.code} error={error} onComplete={onCode} disabled={busy} />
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
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
          >
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" wide loading={busy}>
          {t.signIn.submit}
        </Button>
      </form>
      <div className="my-5 flex items-center gap-3 text-sm text-text-muted">
        <span className="h-px flex-1 bg-border" />
        {t.signIn.or}
        <span className="h-px flex-1 bg-border" />
      </div>
      <Button variant="secondary" size="lg" wide onClick={onPasskey}>
        <Fingerprint aria-hidden className="size-5" />
        {t.signIn.passkey}
      </Button>
    </AuthLayout>
  );
}

export function ChangePasswordScreen({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = field(form, 'next');
    if (next.length < 12) return setError(t.password.tooShort);
    if (next !== field(form, 'repeat')) return setError(t.password.mismatch);
    setBusy(true);
    setError(undefined);
    const { error: failure } = await authClient.changePassword({
      currentPassword: field(form, 'current'),
      newPassword: next,
      revokeOtherSessions: true,
    });
    setBusy(false);
    if (failure)
      return setError(
        failure.code === 'PASSWORD_COMPROMISED' ? t.password.breached : t.password.failed,
      );
    await refresh();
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
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
          >
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" wide loading={busy}>
          {t.password.submit}
        </Button>
      </form>
    </AuthLayout>
  );
}

export function StepUpScreen({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const [error, setError] = useState<string>();
  async function confirm() {
    const result = await authClient.signIn.passkey();
    if (result?.error) return setError(t.signIn.passkeyFailed);
    await refresh();
  }
  return (
    <AuthLayout college={college}>
      <Heading level={2}>{t.security.stepUpTitle}</Heading>
      <p className="mb-6 mt-2 text-text-muted">{t.security.stepUpLead}</p>
      {error ? (
        <p
          role="alert"
          className="mb-4 rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
        >
          {error}
        </p>
      ) : null}
      <Button size="lg" wide onClick={confirm}>
        <Fingerprint aria-hidden className="size-5" />
        {t.security.stepUp}
      </Button>
    </AuthLayout>
  );
}
