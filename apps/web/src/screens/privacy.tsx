// The privacy centre (J1.8): the notice at first sign-in, and one switch per optional purpose,
// locked for a student under 18 until their parent's letter is recorded.
import { Button, Card, ErrorState, LoadingList, PageHeader, Switch } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useAction } from '../action.tsx';
import { apiJson, type Bootstrap, type Me } from '../api.ts';
import { AuthLayout, AuthTitle } from '../brand.tsx';
import { p } from '../messages-people.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { useRefreshBootstrap } from './auth.tsx';
import { YourRights } from './rights.tsx';

interface Privacy {
  minor: boolean;
  purposes: { key: string; on: boolean; locked: boolean }[];
}

const privacyQuery = { queryKey: ['privacy'], queryFn: () => apiJson<Privacy>('/api/me/privacy') };

function Notice() {
  return (
    <div className="flex flex-col gap-3 text-text-muted">
      {p.privacy.notice.map((para) => (
        <p key={para}>{para}</p>
      ))}
    </div>
  );
}

/** Shown once per notice version, before anything else after sign-in. */
export function NoticeScreen({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const action = useAction();
  return (
    <AuthLayout college={college}>
      <span
        aria-hidden
        className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink"
      >
        <ShieldCheck className="size-6" />
      </span>
      <AuthTitle>{p.privacy.noticeTitle}</AuthTitle>
      <div className="mb-6 mt-2">
        <Notice />
      </div>
      {action.error ? (
        <p
          role="alert"
          className="mb-4 rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
        >
          {action.error}
        </p>
      ) : null}
      <Button
        size="lg"
        wide
        loading={action.busy}
        onClick={() =>
          void action.run(async () => {
            await apiJson('/api/me/privacy/notice', 'POST');
            await refresh();
          })
        }
      >
        {p.privacy.accept}
      </Button>
    </AuthLayout>
  );
}

export default function PrivacyScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const queryClient = useQueryClient();
  const privacy = useQuery(privacyQuery);
  const action = useAction();
  const toggle = (purpose: string, on: boolean) =>
    void action.run(async () => {
      const next = await apiJson<Privacy>('/api/me/privacy/consents', 'POST', { purpose, on });
      queryClient.setQueryData(['privacy'], next);
    });
  return (
    <Shell data={data} me={me} active="privacy">
      <PageHeader title={p.privacy.title}>{p.privacy.lead}</PageHeader>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="p-6">
          <Notice />
        </Card>
        <Card className="flex flex-col gap-2 p-6">
          <h2 className="font-display text-xl font-semibold">{p.privacy.choices}</h2>
          {privacy.isPending ? (
            <LoadingList rows={4} label={p.privacy.loading} />
          ) : privacy.error ? (
            <ErrorState
              title={navigator.onLine ? p.privacy.unreachable : t.app.offlineAction}
              onRetry={() => void privacy.refetch()}
              retryLabel={t.app.retry}
            />
          ) : (
            <>
              {privacy.data.minor ? (
                <p className="text-sm text-text-muted">{p.privacy.minor}</p>
              ) : null}
              {privacy.data.purposes.map((x) => (
                <div key={x.key}>
                  {x.locked ? (
                    <div className="flex min-h-11 items-center justify-between gap-4 opacity-70">
                      <span className="font-medium">{p.person.purposes[x.key] ?? x.key}</span>
                      <span className="text-sm text-text-muted">{p.privacy.locked}</span>
                    </div>
                  ) : (
                    <Switch
                      label={p.person.purposes[x.key] ?? x.key}
                      checked={x.on}
                      onCheckedChange={(on) => toggle(x.key, on)}
                    />
                  )}
                </div>
              ))}
            </>
          )}
          {action.error ? (
            <p
              role="alert"
              className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
            >
              {action.error}
            </p>
          ) : null}
        </Card>
        <YourRights me={me} />
      </div>
    </Shell>
  );
}
