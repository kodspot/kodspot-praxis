// A forgotten password (J1.10): /forgot asks for the link, /reset#<token> sets the new password.
// As in the invite link, the token sits in the fragment, so it never reaches a server log or a
// Referer; it is read once and wiped from the address bar and history.
import { Button, PasswordField, TextField } from '@praxis/ui';
import { Link, useNavigate } from '@tanstack/react-router';
import { KeyRound, MailCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { auth } from '../auth-client.ts';
import { field } from '../api.ts';
import { AuthLayout, AuthTitle } from '../brand.tsx';
import { CAPTCHA_CODES, useCaptcha } from '../captcha.tsx';
import { rs } from '../messages-reset.ts';
import { t } from '../messages.ts';
import { ErrorText, useAuthAction } from './auth.tsx';

const badge =
  'mb-4 inline-flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink';
const back =
  'self-center rounded text-sm font-semibold text-accent-ink underline underline-offset-4';

export function ForgotScreen({ college }: { college: string }) {
  const { busy, error, run } = useAuthAction();
  const captcha = useCaptcha();
  const [sentTo, setSentTo] = useState<string>();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = field(new FormData(event.currentTarget), 'email').trim();
    return run(async () => {
      const { error: failure } = await (
        await auth()
      ).requestPasswordReset({
        email,
        fetchOptions: { headers: captcha.headers() },
      });
      captcha.renew();
      if (failure?.code && CAPTCHA_CODES.has(failure.code)) return t.signIn.captcha;
      if (failure) return failure.status === 429 ? t.signIn.busy : t.app.offlineAction;
      setSentTo(email);
      return undefined;
    });
  }

  return (
    <AuthLayout college={college}>
      <span aria-hidden className={badge}>
        {sentTo ? <MailCheck className="size-6" /> : <KeyRound className="size-6" />}
      </span>
      <AuthTitle>{rs.forgot.title}</AuthTitle>
      {sentTo ? (
        <p role="status" className="mb-6 mt-2 text-text-muted">
          {rs.forgot.sent(sentTo)}
        </p>
      ) : (
        <>
          <p className="mb-6 mt-2 text-text-muted">{rs.forgot.lead}</p>
          <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
            <TextField
              label={t.signIn.email}
              name="email"
              type="email"
              autoComplete="username"
              required
            />
            {captcha.element}
            <ErrorText error={error ?? (captcha.failed ? t.signIn.captchaFailed : undefined)} />
            <Button type="submit" size="lg" wide loading={busy} disabled={!captcha.ready}>
              {rs.forgot.submit}
            </Button>
          </form>
        </>
      )}
      <Link to="/" className={`${back} mt-6 block w-fit`}>
        {rs.forgot.back}
      </Link>
    </AuthLayout>
  );
}

export function ResetScreen({ college }: { college: string }) {
  const navigate = useNavigate();
  // Read once, without side effects (React may run this twice); wiped from the address bar after.
  const [token] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const { busy, error, setError, run } = useAuthAction();
  const [expired, setExpired] = useState(false);
  const [done, setDone] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = field(form, 'next');
    if (next.length < 12) return setError(t.password.tooShort);
    if (next !== field(form, 'repeat')) return setError(t.password.mismatch);
    return run(async () => {
      const { error: failure } = await (await auth()).resetPassword({ newPassword: next, token });
      if (failure?.code === 'PASSWORD_COMPROMISED') return t.password.breached;
      if (failure?.code === 'INVALID_TOKEN') {
        setExpired(true);
        return rs.reset.invalid;
      }
      if (failure) return failure.status === 429 ? t.signIn.busy : t.app.offlineAction;
      setDone(true);
      return undefined;
    });
  }

  if (done) {
    return (
      <AuthLayout college={college}>
        <span aria-hidden className={badge}>
          <KeyRound className="size-6" />
        </span>
        <AuthTitle>{rs.reset.doneTitle}</AuthTitle>
        <p role="status" className="mb-6 mt-2 text-text-muted">
          {rs.reset.done}
        </p>
        <Button size="lg" wide onClick={() => void navigate({ to: '/' })}>
          {rs.reset.signIn}
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout college={college}>
      <span aria-hidden className={badge}>
        <KeyRound className="size-6" />
      </span>
      <AuthTitle>{rs.reset.title}</AuthTitle>
      <p className="mb-6 mt-2 text-text-muted">{token ? rs.reset.lead : rs.reset.missing}</p>
      {token && !expired ? (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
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
            {rs.reset.submit}
          </Button>
        </form>
      ) : (
        <>
          <ErrorText error={error} />
          <Link to="/forgot" className={`${back} mt-4 block w-fit`}>
            {rs.reset.again}
          </Link>
        </>
      )}
    </AuthLayout>
  );
}
