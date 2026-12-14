// The professor's live view of a practical (Phase 15f): who is on which dish, how far each sheet
// has got, its costing and photos, and who has no dish yet, with a way to put them on one.
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  SelectField,
  StatTile,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { p } from '../messages-planner.ts';
import { sessionTitle } from '../messages-sessions.ts';
import { t } from '../messages.ts';
import { dayLabel, type Session } from '../sessions-data.ts';
import { Shell } from '../shell.tsx';

interface LiveStudent {
  studentId: string;
  name: string;
  recordId: string;
  status: string;
  unpriced: number;
  photos: number;
  updatedAt: string;
}
interface Live {
  dishes: {
    dishId: string;
    name: string;
    teamSize: number | null;
    onMenu: boolean;
    students: LiveStudent[];
  }[];
  unplaced: { studentId: string; name: string }[];
  students: number;
  syllabus: { dishId: string; name: string }[];
}

export default function LiveScreen({ data, me, id }: { data: Bootstrap; me: Me; id: string }) {
  const navigate = useNavigate();
  const allowed = can(me, 'sessions.manage');
  const session = useQuery({
    queryKey: ['sessions', 'one', id],
    queryFn: () => apiJson<Session>(`/api/sessions/${id}`),
    enabled: allowed,
  });
  const live = useQuery({
    queryKey: ['sessions', 'live', id],
    queryFn: () => apiJson<Live>(`/api/sessions/${id}/live`),
    enabled: allowed,
    refetchInterval: 15_000,
  });
  if (!allowed)
    return (
      <Shell data={data} me={me} active="sessions">
        <PageHeader title={p.live.title} />
        <NoPermissionState title={p.live.noPermission} />
      </Shell>
    );
  const failed = session.error ?? live.error;
  return (
    <Shell data={data} me={me} active="sessions">
      <div className="mb-2">
        <Button variant="ghost" onClick={() => void navigate({ to: `/sessions/${id}/plan` })}>
          {p.live.back}
        </Button>
      </div>
      <PageHeader title={p.live.title}>
        {session.data ? (
          <span>
            {sessionTitle(session.data)} · {dayLabel(session.data.scheduledOn)} ·{' '}
            {session.data.startTime}
          </span>
        ) : null}
      </PageHeader>
      {failed && !(session.data && live.data) ? (
        <ErrorState
          title={navigator.onLine ? p.live.unreachable : p.live.offline}
          onRetry={() => void Promise.all([session.refetch(), live.refetch()])}
          retryLabel={t.app.retry}
        />
      ) : session.data && live.data ? (
        <Board
          sessionId={id}
          live={live.data}
          published={session.data.publishState === 'published'}
        />
      ) : (
        <LoadingList rows={5} label={p.live.loading} />
      )}
    </Shell>
  );
}

function Board({
  sessionId,
  live,
  published,
}: {
  sessionId: string;
  live: Live;
  published: boolean;
}) {
  const navigate = useNavigate();
  const all = live.dishes.flatMap((d) => d.students);
  const placed = new Set(all.map((x) => x.studentId)).size;
  const handedIn = all.filter((x) => x.status !== 'draft').length;
  return (
    <div className="flex flex-col gap-5">
      <p className="text-text-muted">{p.live.lead}</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatTile label={p.live.placed} value={String(placed)} note={p.live.of(live.students)} />
        <StatTile label={p.live.handedIn} value={String(handedIn)} />
        <StatTile label={p.live.noDish} value={String(live.unplaced.length)} />
      </div>
      {published ? (
        <Unplaced sessionId={sessionId} live={live} />
      ) : (
        <p className="text-text-muted">{p.live.notPublished}</p>
      )}
      {live.dishes.length === 0 ? <EmptyState title={p.live.noMenu} /> : null}
      <div className="grid gap-4 md:grid-cols-2">
        {live.dishes.map((d) => (
          <section key={d.dishId} aria-label={d.name} className="min-w-0">
            <Card className="flex h-full min-w-0 flex-col gap-2 p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="min-w-0 font-display text-lg font-semibold">{d.name}</h2>
                <span className="text-sm text-text-muted">
                  {p.live.places(d.students.length, d.teamSize)}
                </span>
              </div>
              {d.onMenu ? null : <Badge tone="neutral">{p.live.notOnMenu}</Badge>}
              {d.students.length === 0 ? (
                <p className="text-sm text-text-muted">{p.live.nobody}</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {d.students.map((x) => (
                    <li key={x.recordId} className="flex flex-col gap-1 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button
                          variant="ghost"
                          className="-ml-3"
                          aria-label={p.live.sheet(x.name)}
                          onClick={() => void navigate({ to: `/records/${x.recordId}` })}
                        >
                          {x.name}
                        </Button>
                        <Badge tone={x.status === 'draft' ? 'neutral' : 'success'}>
                          {p.live.status[x.status] ?? x.status}
                        </Badge>
                      </div>
                      <span className="flex flex-wrap gap-x-3 text-xs text-text-muted">
                        {x.unpriced > 0 ? (
                          <span className="text-warning">{p.live.unpriced(x.unpriced)}</span>
                        ) : null}
                        <span>{p.live.photos(x.photos)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Students with no dish yet, each with a way to put them on one. */
function Unplaced({ sessionId, live }: { sessionId: string; live: Live }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [choice, setChoice] = useState<Record<string, string>>({});
  const menu = live.dishes.filter((d) => d.onMenu);
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-display text-lg font-semibold">{p.live.unplacedTitle}</h2>
      {live.unplaced.length === 0 ? (
        <p className="text-text-muted">{p.live.unplacedNone}</p>
      ) : (
        <>
          <p className="text-sm text-text-muted">{p.live.putNote}</p>
          <Problem>{action.error}</Problem>
          <ul className="flex flex-col gap-3">
            {live.unplaced.map((x) => (
              <li key={x.studentId} className="flex flex-wrap items-end gap-2">
                <SelectField
                  className="min-w-48 flex-1"
                  label={x.name}
                  value={choice[x.studentId] ?? ''}
                  onChange={(e) => setChoice((all) => ({ ...all, [x.studentId]: e.target.value }))}
                  options={[
                    { value: '', label: p.live.choose },
                    ...menu.map((d) => ({
                      value: d.dishId,
                      label: `${d.name} · ${p.live.places(d.students.length, d.teamSize)}`,
                    })),
                    ...live.syllabus.map((d) => ({
                      value: d.dishId,
                      label: `${d.name} · ${p.live.notOnMenu}`,
                    })),
                  ]}
                />
                <Button
                  variant="secondary"
                  aria-label={p.live.putFor(x.name)}
                  disabled={!choice[x.studentId] || action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      await apiJson('/api/records/assign', 'POST', {
                        sessionId,
                        dishId: choice[x.studentId],
                        studentId: x.studentId,
                      });
                      await queryClient.invalidateQueries({
                        queryKey: ['sessions', 'live', sessionId],
                      });
                    })
                  }
                >
                  {p.live.put}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
