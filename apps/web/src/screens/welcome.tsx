// The invite link (J1.2): /welcome#<token>. The token sits in the fragment, so it never reaches a
// server log or a Referer; it is read once and wiped from the address bar and history.
import { Button, Heading, PasswordField } from '@praxis/ui';
import { useNavigate } from '@tanstack/react-router';
import { KeyRound } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAction } from '../action.tsx';
import { apiJson, field } from '../api.ts';
import { AuthLayout } from '../brand.tsx';
import { p } from '../messages-people.ts';
import { t } from '../messages.ts';

export default function WelcomeScreen({ college }: { college: string }) {
  const navigate = useNavigate();
  // Read once, without side effects (React may run this twice); wiped from the address bar after.
  const [token] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const [email, setEmail] = useState<string>();
  const action = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = field(form, 'next');
    if (password.length < 12) return action.setError(t.password.tooShort);
    if (password !== field(form, 'repeat')) return action.setError(t.password.mismatch);
    return action.run(async () => {
      const done = await apiJson<{ email: string }>('/api/invites/accept', 'POST', {
        token,
        password,
      });
      setEmail(done.email);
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
      {email ? (
        <>
          <Heading level={2}>{p.welcome.doneTitle}</Heading>
          <p className="mb-6 mt-2 text-text-muted">{p.welcome.done(email)}</p>
          <Button size="lg" wide onClick={() => void navigate({ to: '/' })}>
            {p.welcome.signIn}
          </Button>
        </>
      ) : (
        <>
          <Heading level={2}>{p.welcome.title}</Heading>
          <p className="mb-6 mt-2 text-text-muted">{token ? p.welcome.lead : p.welcome.missing}</p>
          {token ? (
            <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
              <PasswordField
                label={p.welcome.next}
                name="next"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
              />
              <PasswordField
                label={p.welcome.repeat}
                name="repeat"
                autoComplete="new-password"
                required
              />
              {action.error ? (
                <p
                  role="alert"
                  className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
                >
                  {action.error}
                </p>
              ) : null}
              <Button type="submit" size="lg" wide loading={action.busy}>
                {p.welcome.save}
              </Button>
            </form>
          ) : null}
        </>
      )}
    </AuthLayout>
  );
}
