// Account security: add a passkey, or set up an authenticator app with backup codes. Loaded only
// when needed, so its QR encoder stays out of the first download.
import { authClient } from '@praxis/auth/client';
import {
  Badge,
  Button,
  ErrorState,
  Heading,
  LoadingList,
  OtpField,
  PasswordField,
} from '@praxis/ui';
import { Fingerprint, ShieldCheck, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { encode } from 'uqr';
import { field, isStaff, type Me } from '../api.ts';
import { AuthLayout } from '../brand.tsx';
import { t } from '../messages.ts';
import { useRefreshBootstrap } from './auth.tsx';

export function SecurityScreen({
  college,
  me,
  onDone,
  forced = false,
}: {
  college: string;
  me: Me;
  onDone?: () => void;
  /** Shown as a forced first step: only the set-up, nothing else. */
  forced?: boolean;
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
      {forced ? null : <Sessions />}
    </AuthLayout>
  );
}

interface DeviceSession {
  id: string;
  token: string;
  userAgent?: string | null | undefined;
  updatedAt: Date;
}

/** A plain name for a device from its browser's user agent. */
function deviceName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? '';
  const device = /iPhone|iPad/.test(ua)
    ? 'iPhone or iPad'
    : /Android/.test(ua)
      ? 'Android phone'
      : /Windows/.test(ua)
        ? 'Windows computer'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : 'Device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'a browser';
  return `${device}, ${browser}`;
}

/** Where the person is signed in, and a way to sign out everywhere else (SECURITY.md section 3). */
function Sessions() {
  const [sessions, setSessions] = useState<DeviceSession[]>();
  const [current, setCurrent] = useState<string>();
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    const [list, mine] = await Promise.all([authClient.listSessions(), authClient.getSession()]);
    if (list.error || !list.data) return setFailed(true);
    setSessions(list.data);
    setCurrent(mine.data?.session.token);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <section className="mt-8 border-t border-border pt-6" aria-labelledby="sessions-title">
      <h3 id="sessions-title" className="font-display text-lg font-semibold">
        {t.security.sessions}
      </h3>
      {failed ? (
        <ErrorState
          title={t.app.unreachable}
          onRetry={() => void load()}
          retryLabel={t.app.retry}
        />
      ) : !sessions ? (
        <LoadingList rows={2} label={t.security.sessions} />
      ) : (
        <>
          <ul className="mt-3 flex flex-col divide-y divide-border">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{deviceName(s.userAgent)}</span>
                  <span className="block text-sm text-text-muted">
                    {t.security.lastActive} {when.format(new Date(s.updatedAt))}
                  </span>
                </span>
                {s.token === current ? <Badge tone="success">{t.security.thisDevice}</Badge> : null}
              </li>
            ))}
          </ul>
          {sessions.length > 1 ? (
            <Button
              variant="secondary"
              wide
              className="mt-3"
              onClick={() => void authClient.revokeOtherSessions().then(load)}
            >
              {t.security.signOutOthers}
            </Button>
          ) : null}
        </>
      )}
    </section>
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
