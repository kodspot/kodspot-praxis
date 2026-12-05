// The inbox (J7.2, J7.7): what happened to the person's records, newest first. Opening a message
// marks it read and goes to its record. Loaded when first opened.
import { Button, Card, EmptyState, PageHeader } from '@praxis/ui';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Problem, useAction } from '../action.tsx';
import { apiJson, type Bootstrap, type Me } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { m } from '../messages-marking.ts';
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
                      })
                    }
                  >
                    <span className={n.readAt ? 'font-medium' : 'font-bold'}>
                      {n.readAt ? null : <span className="sr-only">{m.inbox.unread}: </span>}
                      {n.title}
                    </span>
                    {n.body ? (
                      <span className="line-clamp-2 text-sm text-text-muted">{n.body}</span>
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
