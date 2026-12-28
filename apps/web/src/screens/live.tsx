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
  Sheet,
  StatTile,
  Tabs,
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
  urn?: string | null;
  recordId: string;
  teamNo: number;
  status: string;
  unpriced: number;
  photos: number;
  photoIds: string[];
  updatedAt: string;
}
interface Live {
  dishes: {
    dishId: string;
    name: string;
    courseId: string | null;
    teamSize: number | null;
    onMenu: boolean;
    students: LiveStudent[];
  }[];
  unplaced: { studentId: string; name: string; urn?: string | null }[];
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
  const queryClient = useQueryClient();
  const action = useAction();
  const [view, setView] = useState('dishes');
  // The student whose team is being changed, with their dish (Phase 21a).
  const [moving, setMoving] = useState<{ dishId: string; student: LiveStudent } | null>(null);
  const movingDish = live.dishes.find((d) => d.dishId === moving?.dishId);
  const move = (recordId: string, team: number | 'alone') =>
    void action.run(async () => {
      setMoving(null);
      await apiJson(`/api/records/${recordId}/team`, 'POST', { team });
      await queryClient.invalidateQueries({ queryKey: ['sessions', 'live', sessionId] });
    });
  // Only a sheet with nothing on it goes; the server says so for any other (audit A8).
  const takeOff = (recordId: string) =>
    void action.run(async () => {
      await apiJson(`/api/records/${recordId}`, 'DELETE');
      await queryClient.invalidateQueries({ queryKey: ['sessions', 'live', sessionId] });
    });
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
      <Tabs
        value={view}
        onValueChange={setView}
        items={[
          { value: 'dishes', label: p.live.dishesTab, content: null },
          { value: 'photos', label: p.live.photosTab, content: null },
        ]}
      />
      {view === 'photos' ? <PhotoWall live={live} /> : null}
      <Problem>{action.error}</Problem>
      {moving && movingDish ? (
        <Sheet
          open
          onOpenChange={(next) => (next ? undefined : setMoving(null))}
          title={p.live.moveTitle(moving.student.name)}
          description={p.live.moveLead}
        >
          <div className="flex flex-col gap-2">
            {[...new Set(movingDish.students.map((y) => y.teamNo))]
              .filter((no) => no !== moving.student.teamNo)
              .toSorted((m, n) => m - n)
              .map((no) => (
                <Button
                  key={no}
                  variant="secondary"
                  wide
                  onClick={() => move(moving.student.recordId, no)}
                >
                  {p.live.moveTo(
                    no,
                    movingDish.students
                      .filter((y) => y.teamNo === no)
                      .map((y) => y.name)
                      .join(', '),
                  )}
                </Button>
              ))}
            {movingDish.students.filter((y) => y.teamNo === moving.student.teamNo).length > 1 ? (
              <Button
                variant="secondary"
                wide
                onClick={() => move(moving.student.recordId, 'alone')}
              >
                {p.live.moveAlone}
              </Button>
            ) : null}
          </div>
        </Sheet>
      ) : null}
      <div className={`grid gap-4 md:grid-cols-2 ${view === 'photos' ? 'hidden' : ''}`}>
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
                          {x.urn ? (
                            <span className="tabular text-sm font-normal text-text-muted">
                              {x.urn}
                            </span>
                          ) : null}
                        </Button>
                        <Badge tone={x.status === 'draft' ? 'neutral' : 'success'}>
                          {p.live.status[x.status] ?? x.status}
                        </Badge>
                      </div>
                      <span className="flex flex-wrap items-center gap-x-3 text-xs text-text-muted">
                        {/* With one student on the dish there is nothing to say or change. */}
                        {d.students.length > 1 ? (
                          <>
                            <span>
                              {d.students.filter((y) => y.teamNo === x.teamNo).length > 1
                                ? p.live.team(x.teamNo)
                                : p.live.alone}
                            </span>
                            <Button
                              variant="ghost"
                              className="-my-2 text-xs"
                              aria-label={p.live.changeFor(x.name)}
                              disabled={action.busy}
                              onClick={() => setMoving({ dishId: d.dishId, student: x })}
                            >
                              {p.live.change}
                            </Button>
                          </>
                        ) : null}
                        {x.status === 'draft' && x.photos === 0 ? (
                          <Button
                            variant="ghost"
                            className="-my-2 text-xs"
                            aria-label={p.live.removeFor(x.name)}
                            disabled={action.busy}
                            onClick={() => takeOff(x.recordId)}
                          >
                            {p.live.remove}
                          </Button>
                        ) : null}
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

/**
 * The photo wall (Phase 15h): every ready dish photo of the practical, by course in the college's
 * serving order and by dish, each with its student; a photo opens the student's sheet.
 */
function PhotoWall({ live }: { live: Live }) {
  const navigate = useNavigate();
  const courses = useQuery({
    queryKey: ['catalogue', 'courses'],
    queryFn: () =>
      apiJson<{ id: string; name: string; parentId: string | null }[]>('/api/catalogue/courses'),
    staleTime: 600_000,
  });
  const order = courses.data?.map((c) => c.id) ?? [];
  const nameOf = (id: string | null) => {
    const course = courses.data?.find((c) => c.id === id);
    const parent = courses.data?.find((c) => c.id === course?.parentId);
    return course ? (parent ? `${parent.name} · ${course.name}` : course.name) : p.live.otherDishes;
  };
  const withPhotos = live.dishes.filter((d) => d.students.some((x) => x.photoIds.length > 0));
  const groupOf = (d: Live['dishes'][number]) =>
    d.courseId !== null && order.includes(d.courseId) ? d.courseId : null;
  const groups = [...order, null]
    .map((courseId) => ({ courseId, dishes: withPhotos.filter((d) => groupOf(d) === courseId) }))
    .filter((g) => g.dishes.length > 0);
  if (withPhotos.length === 0) return <EmptyState title={p.live.noPhotos} />;
  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => (
        <section
          key={g.courseId ?? 'none'}
          aria-label={nameOf(g.courseId)}
          className="flex flex-col gap-4"
        >
          <h2 className="text-sm font-semibold uppercase tracking-wide text-accent-ink">
            {nameOf(g.courseId)}
          </h2>
          {g.dishes.map((d) => (
            <div key={d.dishId} className="flex flex-col gap-2">
              <h3 className="font-display text-lg font-semibold">{d.name}</h3>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {d.students.flatMap((x) =>
                  x.photoIds.map((photo) => (
                    <li key={photo}>
                      <button
                        type="button"
                        className="flex w-full flex-col gap-1 text-left"
                        aria-label={p.live.photoOf(d.name, x.name)}
                        onClick={() => void navigate({ to: `/records/${x.recordId}` })}
                      >
                        <img
                          src={`/api/media/${photo}?size=thumb`}
                          alt=""
                          loading="lazy"
                          className="aspect-square w-full rounded-md border border-border object-cover"
                        />
                        <span className="text-sm font-medium">{x.name}</span>
                      </button>
                    </li>
                  )),
                )}
              </ul>
            </div>
          ))}
        </section>
      ))}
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
                  label={x.urn ? `${x.name} · ${x.urn}` : x.name}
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
