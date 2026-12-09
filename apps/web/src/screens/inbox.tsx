// The inbox (J7.2, J7.7, J10.2): what happened to the person's records and the college's
// announcements, newest first. Opening a message marks it read and goes to its record, or for an
// announcement shows all of it. Notifications on this phone are turned on here, from a tap (J10.4).
import { Button, Card, EmptyState, PageHeader } from '@praxis/ui';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, type Bootstrap, type Me } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { an } from '../messages-announcements.ts';
import { m } from '../messages-marking.ts';
import { canInstall, install } from '../install.ts';
import { pushState, turnOffPush, turnOnPush, type PushState } from '../push.ts';
import { Shell } from '../shell.tsx';

export interface InboxPage {
  items: {
    id: string;
    title: string;
    body: string;
    link: string | null;
    createdAt: string;
    readAt: string | null;
  }[];
  unread: number;
  next: string | null;
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

export default function InboxScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const action = useAction();
  const [opened, setOpened] = useState<string>();
  const query = useInfiniteQuery({
    queryKey: ['notifications', 'list'],
    queryFn: ({ pageParam }) =>
      apiJson<InboxPage>(
        `/api/notifications${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const unread = query.data?.pages[0]?.unread ?? 0;
  const done = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });
  return (
    <Shell data={data} me={me} active="inbox">
      <PageHeader
        title={m.inbox.title}
        action={
          unread > 0 ? (
            <Button
              variant="secondary"
              loading={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await apiJson('/api/notifications/read-all', 'POST');
                  await done();
                })
              }
            >
              {m.inbox.readAll}
            </Button>
          ) : undefined
        }
      >
        {m.inbox.lead}
      </PageHeader>
      <Problem>{action.error}</Problem>
      <PushCard userId={me.id} />
      <ListStates
        labels={m.inbox}
        query={{
          isPending: query.isPending,
          error: query.error,
          data: query.data?.pages.flatMap((p) => p.items),
          refetch: query.refetch,
        }}
        empty={<EmptyState title={m.inbox.emptyTitle}>{m.inbox.empty}</EmptyState>}
      >
        {(rows) => (
          <Card className="px-4">
            <ul>
              {rows.map((n) => (
                <li key={n.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    className="flex w-full flex-col gap-1 py-3 text-left"
                    onClick={() =>
                      void action.run(async () => {
                        if (!n.readAt) await apiJson(`/api/notifications/${n.id}/read`, 'POST');
                        await done();
                        if (n.link) await navigate({ to: n.link });
                        else setOpened(opened === n.id ? undefined : n.id);
                      })
                    }
                  >
                    <span className={n.readAt ? 'font-medium' : 'font-bold'}>
                      {n.readAt ? null : <span className="sr-only">{m.inbox.unread}: </span>}
                      {n.title}
                    </span>
                    {n.body ? (
                      <span
                        className={
                          opened === n.id
                            ? 'whitespace-pre-wrap text-sm'
                            : 'line-clamp-2 text-sm text-text-muted'
                        }
                      >
                        {n.body}
                      </span>
                    ) : null}
                    <span className="text-xs text-text-muted">{when(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </ListStates>
      {query.hasNextPage ? (
        <Button
          variant="secondary"
          className="mt-3"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {m.inbox.more}
        </Button>
      ) : null}
    </Shell>
  );
}

/** Notifications on this phone: on only after a tap; on an iPhone, after installing (J10.4). */
function PushCard({ userId }: { userId: string }) {
  const action = useAction();
  const [state, setState] = useState<PushState>();
  const [failed, setFailed] = useState(false);
  const key = useQuery({
    queryKey: ['push', 'key'],
    queryFn: () => apiJson<{ publicKey: string | null }>('/api/push/key'),
    staleTime: Infinity,
  });
  useEffect(() => {
    void pushState()
      .then(setState)
      .catch(() => setState('unsupported'));
  }, []);
  // Quiet until it knows: no flash of a button that is then taken away.
  if (!state || key.isPending) return null;
  const publicKey = key.data?.publicKey ?? null;
  let body;
  if (state === 'on')
    body = (
      <>
        <p className="text-sm">{an.push.on}</p>
        <Button
          variant="ghost"
          loading={action.busy}
          onClick={() =>
            void action.run(async () => {
              await turnOffPush();
              setState('off');
            })
          }
        >
          {an.push.turnOff}
        </Button>
      </>
    );
  else if (state === 'blocked') body = <p className="text-sm text-text-muted">{an.push.blocked}</p>;
  else if (state === 'install-first')
    body = <p className="text-sm text-text-muted">{an.push.installFirst}</p>;
  else if (state === 'unsupported')
    body = <p className="text-sm text-text-muted">{an.push.unsupported}</p>;
  else if (!publicKey) body = <p className="text-sm text-text-muted">{an.push.notSetUp}</p>;
  else
    body = (
      <>
        <p className="text-sm text-text-muted">{an.push.off}</p>
        <Button
          loading={action.busy}
          onClick={() =>
            void action.run(async () => {
              setFailed(false);
              // A browser refusal is not the server's: say so plainly.
              setState(
                await turnOnPush(publicKey, userId).catch((error: unknown) => {
                  if (error instanceof ApiError) throw error;
                  setFailed(true);
                  return 'off' as const;
                }),
              );
            })
          }
        >
          {an.push.turnOn}
        </Button>
      </>
    );
  return (
    <Card className="mb-4 flex flex-col gap-2 p-4">
      <h2 className="font-display font-semibold">{an.push.title}</h2>
      <Problem>{failed ? an.push.failed : action.error}</Problem>
      {body}
      {canInstall() ? (
        <Button variant="secondary" onClick={() => void install()}>
          {an.push.install}
        </Button>
      ) : null}
    </Card>
  );
}
