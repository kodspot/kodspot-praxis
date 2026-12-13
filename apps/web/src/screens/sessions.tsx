// Lab sessions (J3) for staff: plan, change, copy and cancel sessions for the batches you teach
// (the principal: every batch). Students see theirs on the home screen. Loaded when opened.
import {
  Badge,
  Button,
  Card,
  EmptyState,
  NoPermissionState,
  PageHeader,
  SelectField,
  Tabs,
} from '@praxis/ui';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { s, sessionTitle } from '../messages-sessions.ts';
import { dayLabel, type Range, type Session } from '../sessions-data.ts';
import { Shell } from '../shell.tsx';

export default function SessionsScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const [tab, setTab] = useState<string>('upcoming');
  const navigate = useNavigate();
  if (!can(me, 'sessions.manage')) {
    return (
      <Shell data={data} me={me} active="sessions">
        <PageHeader title={s.title} />
        <NoPermissionState title={s.noPermission} />
      </Shell>
    );
  }
  // Planning, changing and copying happen in the planner (Phase 15d).
  const plan = (
    <Button onClick={() => void navigate({ to: '/sessions/new' })}>
      <Plus aria-hidden className="size-4" />
      {s.plan}
    </Button>
  );
  const list = (range: Range, title: string, lead: string) => (
    <SessionList
      range={range}
      empty={
        <EmptyState title={title} action={range === 'upcoming' ? plan : undefined}>
          {lead}
        </EmptyState>
      }
      onOpen={(session) => void navigate({ to: `/sessions/${session.id}/plan` })}
    />
  );
  return (
    <Shell data={data} me={me} active="sessions">
      <PageHeader title={s.title}>{s.lead}</PageHeader>
      <div className="mb-5">{plan}</div>
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          {
            value: 'upcoming',
            label: s.upcoming,
            content: list('upcoming', s.emptyTitle, s.empty),
          },
          { value: 'past', label: s.past, content: list('past', s.pastEmptyTitle, s.pastEmpty) },
        ]}
      />
    </Shell>
  );
}

function SessionList({
  range,
  empty,
  onOpen,
}: {
  range: Range;
  empty: ReactNode;
  onOpen: (session: Session) => void;
}) {
  // A page at a time: a college's year of sessions can run to a thousand.
  const query = useInfiniteQuery({
    queryKey: ['sessions', range, 'pages'],
    queryFn: ({ pageParam }) =>
      apiJson<{ today: string; sessions: Session[]; nextCursor: string | null }>(
        `/api/sessions?range=${range}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const today = query.data?.pages[0]?.today;
  return (
    <ListStates
      labels={s}
      query={{
        isPending: query.isPending,
        error: query.error,
        data: query.data?.pages.flatMap((p) => p.sessions),
        refetch: query.refetch,
      }}
      empty={empty}
    >
      {(rows) => (
        <>
          <Card className="px-4">
            <ul>
              {rows.map((x) => (
                <li key={x.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onOpen(x)}
                    className="flex min-h-14 w-full items-center gap-4 py-2.5 text-left"
                  >
                    <span className="w-24 shrink-0">
                      <span className="block text-sm font-semibold">
                        {x.scheduledOn === today ? s.today : dayLabel(x.scheduledOn)}
                      </span>
                      <span className="block text-sm text-text-muted">{x.startTime}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{sessionTitle(x)}</span>
                      <span className="block truncate text-sm text-text-muted">
                        {[x.batchName, x.dishes.map((d) => d.name).join(', ')]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {x.kind === 'outside_activity' ? (
                      <Badge tone="neutral">{s.kinds.outside_activity}</Badge>
                    ) : null}
                    {x.publishState === 'published' ? null : (
                      <Badge tone="warning">{s.states[x.publishState]}</Badge>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {query.hasNextPage ? (
            <Button
              variant="secondary"
              wide
              className="mt-3"
              loading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {s.more}
            </Button>
          ) : null}
        </>
      )}
    </ListStates>
  );
}

/** When photos are accepted until, and opening uploads again for a while (J5.4). */
export function UploadWindow({ session }: { session: Session }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [minutes, setMinutes] = useState('60');
  const [closesAt, setClosesAt] = useState(session.uploadClosesAt);
  const open = Date.parse(closesAt) > Date.now();
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium">
        {open ? s.window.openUntil(timeOf(closesAt)) : s.window.closedAt(timeOf(closesAt))}
      </p>
      <div className="flex items-end gap-2">
        <SelectField
          className="min-w-0 flex-1"
          label={s.window.forHowLong}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          options={[30, 60, 120, 240].map((m) => ({
            value: String(m),
            label: s.form.hours(m / 60),
          }))}
        />
        <Button
          variant="secondary"
          loading={action.busy}
          onClick={() =>
            void action.run(async () => {
              const done = await apiJson<{ uploadClosesAt: string }>(
                `/api/sessions/${session.id}/upload-window`,
                'POST',
                { minutes: Number(minutes) },
              );
              setClosesAt(done.uploadClosesAt);
              await queryClient.invalidateQueries({ queryKey: ['sessions'] });
            })
          }
        >
          {s.window.open}
        </Button>
      </div>
      <Problem>{action.error}</Problem>
    </div>
  );
}

const timeOf = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
