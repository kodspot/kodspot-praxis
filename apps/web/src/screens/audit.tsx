// The audit log, for the principal: every change in the college, newest first, filtered by the
// start of an action's name, a page at a time; and the check that no entry was altered.
import { Button, Card, EmptyState, PageHeader, TextField } from '@praxis/ui';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { au } from '../messages-audit.ts';
import { BackLink } from '../back-link.tsx';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';

interface Entry {
  seq: number;
  at: string;
  actorKind: 'user' | 'platform' | 'system';
  actor: { id: string; name: string } | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

export default function AuditScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const [filter, setFilter] = useState('');
  const action = useDeferredValue(filter.trim().toLowerCase());
  const valid = /^[a-z_.]{0,80}$/.test(action);
  const pages = useInfiniteQuery({
    queryKey: ['audit', valid ? action : ''],
    queryFn: ({ pageParam }) =>
      apiJson<{ items: Entry[]; nextCursor: string | null }>(
        `/api/audit?${new URLSearchParams({
          ...(valid && action ? { action } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const check = useAction();
  const [result, setResult] = useState<string>();
  return (
    <Shell data={data} me={me} active="settings">
      {can(me, 'settings.manage') ? (
        <BackLink to="/settings" label={t.nav.backTo(t.nav.settings)} />
      ) : null}
      <PageHeader
        title={au.title}
        action={
          <Button
            variant="secondary"
            loading={check.busy}
            onClick={() =>
              void check.run(async () => {
                const done = await apiJson<{ checked: number; brokenAt: number | null }>(
                  '/api/audit/check',
                );
                setResult(
                  done.brokenAt === null ? au.intact(done.checked) : au.broken(done.brokenAt),
                );
              })
            }
          >
            {au.check}
          </Button>
        }
      >
        {au.lead}
      </PageHeader>
      {result ? (
        <p
          role="status"
          className="mb-4 rounded-md bg-surface-sunken px-4 py-3 text-sm font-medium"
        >
          {result}
        </p>
      ) : null}
      <Problem>{check.error}</Problem>
      <TextField
        label={au.filter}
        description={au.filterHint}
        value={filter}
        maxLength={80}
        onChange={(e) => setFilter(e.target.value)}
        className="mb-4 max-w-sm"
      />
      <ListStates
        labels={au}
        query={{
          isPending: pages.isPending,
          error: pages.error,
          data: pages.data?.pages.flatMap((p) => p.items),
          refetch: pages.refetch,
        }}
        empty={<EmptyState title={au.emptyTitle}>{au.empty}</EmptyState>}
      >
        {(rows) => (
          <>
            <Card className="px-4">
              <ul>
                {rows.map((e) => (
                  <li key={e.seq} className="border-b border-border py-3 last:border-b-0">
                    <p className="font-medium">
                      <span className="font-mono text-sm">{e.action}</span>
                      <span className="text-text-muted"> · {e.entityType}</span>
                    </p>
                    <p className="text-sm text-text-muted">
                      {when(e.at)} ·{' '}
                      {e.actorKind === 'user'
                        ? (e.actor?.name ?? '')
                        : e.actorKind === 'system'
                          ? au.system
                          : au.platform}{' '}
                      · #{e.seq}
                    </p>
                    {e.before || e.after ? (
                      <details className="mt-1 text-sm">
                        <summary className="cursor-pointer">{au.details}</summary>
                        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-md bg-surface-sunken p-2 font-mono text-xs">
                          {JSON.stringify({ before: e.before, after: e.after }, null, 2)}
                        </pre>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
            {pages.hasNextPage ? (
              <Button
                variant="secondary"
                className="mt-3"
                loading={pages.isFetchingNextPage}
                onClick={() => void pages.fetchNextPage()}
              >
                {au.more}
              </Button>
            ) : null}
          </>
        )}
      </ListStates>
    </Shell>
  );
}
