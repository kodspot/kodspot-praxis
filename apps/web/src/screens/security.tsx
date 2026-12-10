// Account security: add a passkey, or set up an authenticator app with backup codes. Loaded only
// when needed, so its QR encoder stays out of the first download.
import {
  Badge,
  Button,
  buttonStyle,
  Card,
  ErrorState,
  Heading,
  LoadingList,
  OtpField,
  PasswordField,
  PageHeader,
} from '@praxis/ui';
import { Fingerprint, ShieldCheck, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { encode } from 'uqr';
import { auth } from '../auth-client.ts';
import { apiJson, field, isStaff, type Bootstrap, type Me } from '../api.ts';
import { AuthLayout, AuthTitle } from '../brand.tsx';
import { t } from '../messages.ts';
import { codeError, SignOutButton, useAuthAction, useRefreshBootstrap } from './auth.tsx';
import { sec } from '../messages-security.ts';
import { Shell } from '../shell.tsx';

export function SecurityScreen({
  college,
  me,
  data,
  onDone,
  forced = false,
}: {
  college: string;
  me: Me;
  /** Opened from the menu: shown inside the app, with its navigation, not as a sign-in step. */
  data?: Bootstrap;
  onDone?: () => void;
  /** Shown as a forced first step: only the set-up, nothing else. */
  forced?: boolean;
}) {
  const refresh = useRefreshBootstrap();
  const [notice, setNotice] = useState<string>();
  // A confirmation is announced and takes the focus, which the button that caused it just lost.
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);
  const [totp, setTotp] = useState<{ uri: string; codes: string[] }>();
  const [verified, setVerified] = useState(false);
  const [added, setAdded] = useState(0);
  const [keyCopied, setKeyCopied] = useState(false);
  // A phone that would not add a passkey: the link for its browser, and whether it was copied.
  const [elsewhere, setElsewhere] = useState<'shown' | 'copied'>();
  const { busy, error, run } = useAuthAction();

  const addPasskey = () => {
    setElsewhere(undefined);
    return run(async () => {
      // A phone uses its own fingerprint or face lock: offered every kind, some phones show only a
      // security key over NFC (Kishan, 9 Dec 2026). A laptop may still use a phone or a key.
      const onPhone = matchMedia('(pointer: coarse)').matches;
      const result = await (
        await auth()
      ).passkey.addPasskey(onPhone ? { authenticatorAttachment: 'platform' } : undefined);
      if (result?.error) {
        if ('code' in result.error && result.error.code === 'STRONG_AUTH_REQUIRED')
          return sec.reauth;
        if (onPhone) setElsewhere('shown');
        return isStaff(me) ? `${sec.passkeyFailed} ${sec.passkeyOrApp}` : sec.passkeyFailed;
      }
      setNotice(sec.passkeyAdded);
      setAdded((n) => n + 1);
      await refresh();
      return undefined;
    });
  };

  function startApp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setElsewhere(undefined);
    const password = field(new FormData(event.currentTarget), 'password');
    return run(async () => {
      const { data: app, error: failure } = await (await auth()).twoFactor.enable({ password });
      const code = failure && 'code' in failure ? failure.code : undefined;
      if (code === 'STRONG_AUTH_REQUIRED') return sec.reauth;
      if (code === 'INVALID_PASSWORD') return sec.wrongPassword;
      if (failure || app?.method !== 'totp') return sec.appFailed;
      setTotp({ uri: app.totpURI, codes: app.backupCodes });
      return undefined;
    });
  }

  const verify = (code: string) =>
    run(async () => {
      const { error: failure } = await (await auth()).twoFactor.verifyTotp({ code });
      if (failure) return codeError(failure);
      setVerified(true);
      return undefined;
    });

  // The sign-in step moves on by itself once the factor counts; opened from the menu, the page
  // comes back, saying the app is set up (Kishan, 9 Dec 2026: Done did nothing there).
  const finish = () =>
    void refresh().then(() => {
      if (onDone) return onDone();
      setTotp(undefined);
      setVerified(false);
      setNotice(sec.appAdded);
      return undefined;
    });

  const secret = totp ? (new URL(totp.uri).searchParams.get('secret') ?? '') : '';
  const body = (
    <>
      {notice ? (
        <p
          ref={noticeRef}
          tabIndex={-1}
          role="status"
          className="mb-4 rounded-md bg-success-soft px-4 py-3 text-sm font-medium text-success"
        >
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
      {elsewhere ? (
        <div className="mb-4 flex flex-col gap-3 rounded-md border border-border p-4">
          <p className="text-sm text-text-muted">{sec.elsewhere}</p>
          <p className="break-all font-mono text-sm select-all">{location.origin}</p>
          <Button
            variant="secondary"
            onClick={() =>
              void navigator.clipboard.writeText(location.origin).then(() => setElsewhere('copied'))
            }
          >
            {elsewhere === 'copied' ? sec.copied : sec.copyLink}
          </Button>
        </div>
      ) : null}

      {verified && totp ? (
        <div className="flex flex-col gap-4">
          <Heading level={2} className="text-lg">
            {sec.backupTitle}
          </Heading>
          <p className="text-text-muted">{sec.backupLead}</p>
          <ul className="tabular grid grid-cols-2 gap-2 rounded-md bg-surface-sunken p-4 font-mono text-sm">
            {totp.codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <Button
            variant="secondary"
            onClick={() => void navigator.clipboard.writeText(totp.codes.join('\n'))}
          >
            {sec.copy}
          </Button>
          <Button size="lg" wide onClick={finish}>
            {sec.done}
          </Button>
        </div>
      ) : totp ? (
        <div className="flex flex-col gap-4">
          <p className="text-text-muted">{sec.scan}</p>
          {/* The app on this same phone cannot scan its own screen: the link hands it the key. */}
          <a href={totp.uri} className={buttonStyle({ size: 'lg', wide: true })}>
            <Smartphone aria-hidden className="size-5" />
            {sec.openApp}
          </a>
          <QrCode value={totp.uri} label={sec.qrLabel} />
          <p className="text-sm text-text-muted">
            {sec.manual} <code className="break-all font-mono text-text">{secret}</code>
          </p>
          <Button
            variant="secondary"
            onClick={() =>
              void navigator.clipboard.writeText(secret).then(() => setKeyCopied(true))
            }
          >
            {keyCopied ? sec.copied : sec.copyKey}
          </Button>
          <OtpField label={t.signIn.code} onComplete={verify} disabled={busy} />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Button size="lg" wide onClick={addPasskey} disabled={busy}>
            <Fingerprint aria-hidden className="size-5" />
            {sec.addPasskey}
          </Button>
          {isStaff(me) && me.authenticatorApp ? (
            <p className="flex items-center gap-2 rounded-md border border-border p-4 font-semibold">
              <Smartphone aria-hidden className="size-5" />
              {sec.appOn}
            </p>
          ) : isStaff(me) ? (
            <details className="rounded-md border border-border p-4">
              <summary className="flex cursor-pointer items-center gap-2 font-semibold">
                <Smartphone aria-hidden className="size-5" />
                {sec.useApp}
              </summary>
              <form onSubmit={startApp} className="mt-4 flex flex-col gap-3">
                <PasswordField
                  label={sec.confirmPassword}
                  name="password"
                  autoComplete="current-password"
                  required
                />
                <Button type="submit" variant="secondary" loading={busy}>
                  {sec.showQr}
                </Button>
              </form>
            </details>
          ) : null}
        </div>
      )}
      {forced ? <SignOutButton /> : <Passkeys added={added} />}
      {forced ? null : <Sessions />}
    </>
  );
  if (forced || !data)
    return (
      <AuthLayout college={college}>
        <span
          aria-hidden
          className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink"
        >
          <ShieldCheck className="size-6" />
        </span>
        <AuthTitle>{sec.title}</AuthTitle>
        <p className="mb-6 mt-2 text-text-muted">{isStaff(me) ? sec.staffLead : sec.studentLead}</p>
        {body}
      </AuthLayout>
    );
  return (
    <Shell data={data} me={me} active="security">
      <PageHeader title={sec.title}>{isStaff(me) ? sec.staffLead : sec.studentLead}</PageHeader>
      <Card className="max-w-2xl p-6">{body}</Card>
    </Shell>
  );
}

interface OwnPasskey {
  id: string;
  name?: string | null | undefined;
  createdAt: Date | string;
}

/** The person's passkeys, so one added from a forgotten session can be seen and removed. */
function Passkeys({ added }: { added: number }) {
  const [keys, setKeys] = useState<OwnPasskey[]>();
  const [failed, setFailed] = useState(false);
  const { busy, error, run } = useAuthAction();
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const { data, error: failure } = await (await auth()).passkey.listUserPasskeys();
      if (failure || !data) return setFailed(true);
      return setKeys(data);
    } catch {
      return setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, added]);
  const remove = (id: string) =>
    run(async () => {
      const { error: failure } = await (await auth()).passkey.deletePasskey({ id });
      if (failure)
        return 'code' in failure && failure.code === 'STRONG_AUTH_REQUIRED'
          ? sec.reauth
          : sec.removeFailed;
      await load();
      return undefined;
    });
  const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  return (
    <section className="mt-8 border-t border-border pt-6" aria-labelledby="passkeys-title">
      <h2 id="passkeys-title" className="font-display text-lg font-semibold">
        {sec.passkeys}
      </h2>
      {error ? (
        <p
          role="alert"
          className="mt-3 rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
        >
          {error}
        </p>
      ) : null}
      {failed ? (
        <ErrorState
          title={navigator.onLine ? t.app.unreachable : t.app.offlineAction}
          onRetry={() => void load()}
          retryLabel={t.app.retry}
        />
      ) : !keys ? (
        <LoadingList rows={1} label={sec.passkeys} />
      ) : keys.length === 0 ? (
        <p className="mt-3 text-text-muted">{sec.noPasskeys}</p>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-border">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 py-3">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{k.name || sec.passkeyName}</span>
                <span className="block text-sm text-text-muted">
                  {sec.addedOn} {when.format(new Date(k.createdAt))}
                </span>
              </span>
              <Button variant="ghost" disabled={busy} onClick={() => void remove(k.id)}>
                {sec.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface DeviceSession {
  id: string;
  userAgent: string | null;
  lastActiveAt: string;
  current: boolean;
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
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      setSessions(await apiJson<DeviceSession[]>('/api/me/sessions'));
    } catch {
      setFailed(true);
    }
  }, []);
  const signOutOthers = () =>
    apiJson('/api/me/sessions/sign-out-others', 'POST')
      .then(load)
      .catch(() => setFailed(true));
  const signOutOne = (id: string) =>
    apiJson(`/api/me/sessions/${id}/sign-out`, 'POST')
      .then(load)
      .catch(() => setFailed(true));
  useEffect(() => {
    void load();
  }, [load]);
  const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <section className="mt-8 border-t border-border pt-6" aria-labelledby="sessions-title">
      <h2 id="sessions-title" className="font-display text-lg font-semibold">
        {sec.sessions}
      </h2>
      {failed ? (
        <ErrorState
          title={navigator.onLine ? t.app.unreachable : t.app.offlineAction}
          onRetry={() => void load()}
          retryLabel={t.app.retry}
        />
      ) : !sessions ? (
        <LoadingList rows={2} label={sec.sessions} />
      ) : (
        <>
          <ul className="mt-3 flex flex-col divide-y divide-border">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{deviceName(s.userAgent)}</span>
                  <span className="block text-sm text-text-muted">
                    {sec.lastActive} {when.format(new Date(s.lastActiveAt))}
                  </span>
                </span>
                {s.current ? (
                  <Badge tone="success">{sec.thisDevice}</Badge>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-11"
                    aria-label={sec.signOutOne(deviceName(s.userAgent))}
                    onClick={() => void signOutOne(s.id)}
                  >
                    {sec.signOutShort}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {sessions.length > 1 ? (
            <Button variant="secondary" wide className="mt-3" onClick={() => void signOutOthers()}>
              {sec.signOutOthers}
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
