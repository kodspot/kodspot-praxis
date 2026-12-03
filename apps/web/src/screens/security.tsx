// Account security: add a passkey, or set up an authenticator app with backup codes. Loaded only
// when needed, so its QR encoder stays out of the first download.
import { authClient } from '@praxis/auth/client';
import { Button, Heading, OtpField, PasswordField } from '@praxis/ui';
import { Fingerprint, ShieldCheck, Smartphone } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { encode } from 'uqr';
import { field, isStaff, type Me } from '../api.ts';
import { AuthLayout } from '../brand.tsx';
import { t } from '../messages.ts';
import { useRefreshBootstrap } from './auth.tsx';

export function SecurityScreen({
  college,
  me,
  onDone,
}: {
  college: string;
  me: Me;
  onDone?: () => void;
}) {
  const refresh = useRefreshBootstrap();
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [totp, setTotp] = useState<{ uri: string; codes: string[] }>();
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);

  async function addPasskey() {
    setError(undefined);
    const result = await authClient.passkey.addPasskey();
    if (result?.error) {
      return setError(
        'code' in result.error && result.error.code === 'STRONG_AUTH_REQUIRED'
          ? t.security.reauth
          : t.security.passkeyFailed,
      );
    }
    setNotice(t.security.passkeyAdded);
    await refresh();
  }

  async function startApp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const { data, error: failure } = await authClient.twoFactor.enable({
      password: field(new FormData(event.currentTarget), 'password'),
    });
    setBusy(false);
    if (failure || data?.method !== 'totp') return setError(t.password.failed);
    setTotp({ uri: data.totpURI, codes: data.backupCodes });
  }

  async function verify(code: string) {
    setBusy(true);
    const { error: failure } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (failure) return setError(t.signIn.codeFailed);
    setVerified(true);
  }

  const secret = totp ? (new URL(totp.uri).searchParams.get('secret') ?? '') : '';
  return (
    <AuthLayout college={college}>
      <span
        aria-hidden
        className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink"
      >
        <ShieldCheck className="size-6" />
      </span>
      <Heading level={2}>{t.security.title}</Heading>
      <p className="mb-6 mt-2 text-text-muted">
        {isStaff(me) ? t.security.staffLead : t.security.studentLead}
      </p>
      {notice ? (
        <p className="mb-4 rounded-md bg-success-soft px-4 py-3 text-sm font-medium text-success">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mb-4 rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
        >
          {error}
        </p>
      ) : null}

      {verified && totp ? (
        <div className="flex flex-col gap-4">
          <Heading level={3}>{t.security.backupTitle}</Heading>
          <p className="text-text-muted">{t.security.backupLead}</p>
          <ul className="tabular grid grid-cols-2 gap-2 rounded-md bg-surface-sunken p-4 font-mono text-sm">
            {totp.codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <Button
            variant="secondary"
            onClick={() => void navigator.clipboard.writeText(totp.codes.join('\n'))}
          >
            {t.security.copy}
          </Button>
          <Button size="lg" wide onClick={() => void refresh().then(onDone)}>
            {t.security.done}
          </Button>
        </div>
      ) : totp ? (
        <div className="flex flex-col gap-4">
          <p className="text-text-muted">{t.security.scan}</p>
          <QrCode value={totp.uri} label={t.security.scan} />
          <p className="text-sm text-text-muted">
            {t.security.manual} <code className="break-all font-mono text-text">{secret}</code>
          </p>
          <OtpField label={t.signIn.code} onComplete={verify} disabled={busy} />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Button size="lg" wide onClick={addPasskey}>
            <Fingerprint aria-hidden className="size-5" />
            {t.security.addPasskey}
          </Button>
          {isStaff(me) ? (
            <details className="rounded-md border border-border p-4">
              <summary className="flex cursor-pointer items-center gap-2 font-semibold">
                <Smartphone aria-hidden className="size-5" />
                {t.security.useApp}
              </summary>
              <form onSubmit={startApp} className="mt-4 flex flex-col gap-3">
                <PasswordField
                  label={t.security.confirmPassword}
                  name="password"
                  autoComplete="current-password"
                  required
                />
                <Button type="submit" variant="secondary" loading={busy}>
                  {t.security.showQr}
                </Button>
              </form>
            </details>
          ) : null}
        </div>
      )}
    </AuthLayout>
  );
}

/** A real QR code, drawn as SVG cells from the encoder's grid. */
function QrCode({ value, label }: { value: string; label: string }) {
  const { data, size } = encode(value, { border: 2 });
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      className="mx-auto w-52 rounded-md bg-white"
      shapeRendering="crispEdges"
    >
      {data.flatMap((row, y) =>
        row.map((on, x) =>
          on ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#111" /> : null,
        ),
      )}
    </svg>
  );
}
