// A student's way into their records from today's session (J4.1, J4.5): the menu by course, one
// button per dish with its places (Phase 15e), and, when the session allows it, a dish from the
// subject's syllabus. Part of the today chunk.
import { RECORD_STATUS } from '@praxis/shared';
import { Button, EmptyState, ErrorState, LoadingList, Sheet } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { ApiError, apiJson } from '../api.ts';
import { offlineFirst } from '../offline/sync.ts';
import { r } from '../messages-records.ts';
import { t } from '../messages.ts';
import { addMinutes, type Session } from '../sessions-data.ts';

interface Started {
  id: string;
  dishId: string;
  dishName: string;
  status: string;
}

interface Course {
  id: string;
  name: string;
  parentId: string | null;
}

export function OpenDish({ session }: { session: Session }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const action = useAction();
  const [another, setAnother] = useState(false);
  // A dish others are already on: the student says whether they cook it with them (Phase 21a).
  const [choosing, setChoosing] = useState<{
    id: string;
    name: string;
    teams: { no: number; students: number }[];
  } | null>(null);
  const started = useQuery(
    offlineFirst<Started[]>(['records', session.id], `/api/records?sessionId=${session.id}`),
  );
  const courses = useQuery({
    queryKey: ['catalogue', 'courses'],
    queryFn: () => apiJson<Course[]>('/api/catalogue/courses'),
    staleTime: 600_000,
  });
  // The server says whether others are on the dish (409 choose_team, with the teams): the menu on
  // this phone may be old, and a dish from the syllabus is not on it at all.
  const open = (dish: { id: string; name: string }, team: number | 'alone' | 'ask' = 'ask') =>
    void action.run(async () => {
      try {
        const { id } = await apiJson<{ id: string }>('/api/records', 'POST', {
          sessionId: session.id,
          dishId: dish.id,
          team,
        });
        await navigate({ to: '/records/$id', params: { id } });
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'choose_team') throw error;
        setChoosing({
          ...dish,
          teams: Object.entries(error.issues)
            .filter(([path]) => path.startsWith('team.'))
            .map(([path, students]) => ({ no: Number(path.slice(5)), students: Number(students) }))
            .toSorted((m, n) => m.no - n.no),
        });
      } finally {
        // Places move as classmates pick: show them as they are now.
        void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      }
    });
  const done = new Map((started.data ?? []).map((s) => [s.dishId, s]));
  // Records for dishes picked from the syllabus show up too.
  const extra = (started.data ?? []).filter((s) => !session.dishes.some((d) => d.id === s.dishId));
  // The college's own clock decides; this phone's only says so in time.
  const closesAt = session.pickingClosesAt;
  const closed = closesAt !== null && Date.now() > Date.parse(closesAt);
  const closesTime =
    closesAt === null
      ? null
      : addMinutes(
          session.startTime,
          Math.round((Date.parse(closesAt) - Date.parse(session.startsAt)) / 60_000),
        );
  const item = new Map(session.items.map((i) => [i.dishId, i]));
  const nameOf = (id: string | null) => {
    const course = courses.data?.find((c) => c.id === id);
    const parent = courses.data?.find((c) => c.id === course?.parentId);
    return course ? (parent ? `${parent.name} · ${course.name}` : course.name) : r.noCourse;
  };
  // The menu in the college's serving order, as the planner arranged it.
  const order = courses.data?.map((c) => c.id) ?? [];
  const groupOf = (dishId: string) => {
    const courseId = item.get(dishId)?.courseId ?? null;
    return courseId !== null && order.includes(courseId) ? courseId : null;
  };
  const groups = [...order, null]
    .map((courseId) => ({
      courseId,
      dishes: session.dishes.filter((d) => groupOf(d.id) === courseId),
    }))
    .filter((g) => g.dishes.length > 0);
  const button = (d: { id: string; name: string }) => {
    const mine = done.has(d.id);
    const it = item.get(d.id);
    const places = it?.teamSize ?? null;
    const full = places !== null && (it?.taken ?? 0) >= places;
    return (
      <li key={d.id} className="flex flex-col gap-1">
        <Button
          variant={mine ? 'secondary' : 'primary'}
          wide
          // Closed by this phone's clock is only a hint: the server's clock decides.
          disabled={action.busy || started.isPending || (!mine && full)}
          onClick={() => open(d)}
        >
          {/* Handed in: there is nothing to continue, only to look at (acceptance, 14 Dec 2026). */}
          {mine
            ? done.get(d.id)?.status === RECORD_STATUS.draft
              ? r.continue(d.name)
              : r.view(d.name)
            : r.start(d.name)}
        </Button>
        {places !== null && !mine ? (
          <span className={`text-xs ${full ? 'text-warning' : 'text-text-muted'}`}>
            {r.places(it?.taken ?? 0, places)}
          </span>
        ) : null}
      </li>
    );
  };
  return (
    <div className="flex flex-col gap-3">
      {closesTime ? (
        <p className="text-sm text-text-muted">
          {session.dishes.some((d) => d.kind === 'activity')
            ? closed
              ? r.pickClosedMixed(closesTime)
              : r.pickUntilMixed(closesTime)
            : closed
              ? r.pickClosed(closesTime)
              : r.pickUntil(closesTime)}
        </p>
      ) : null}
      {groups.map((g) => (
        <section
          key={g.courseId ?? 'none'}
          aria-label={nameOf(g.courseId)}
          className="flex flex-col gap-2"
        >
          {groups.length > 1 ? (
            <h4 className="text-xs font-semibold uppercase tracking-wide text-accent-ink">
              {nameOf(g.courseId)}
            </h4>
          ) : null}
          <ul className="flex flex-col gap-2">{g.dishes.map(button)}</ul>
        </section>
      ))}
      {extra.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {extra.map((s) => button({ id: s.dishId, name: s.dishName }))}
        </ul>
      ) : null}
      {session.allowAlternateDish && session.subjectId ? (
        <Button variant="ghost" wide disabled={action.busy} onClick={() => setAnother(true)}>
          {r.another}
        </Button>
      ) : null}
      <Problem>{action.error}</Problem>
      {choosing ? (
        <Sheet
          open
          onOpenChange={(next) => (next ? undefined : setChoosing(null))}
          title={r.teamTitle(choosing.name)}
          description={r.teamLead}
        >
          <div className="flex flex-col gap-2">
            {choosing.teams.map((team, _, all) => (
              <Button
                key={team.no}
                variant="secondary"
                wide
                disabled={action.busy}
                onClick={() => {
                  setChoosing(null);
                  open(choosing, team.no);
                }}
              >
                {all.length === 1 ? r.together(team.students) : r.joinTeam(team.no, team.students)}
              </Button>
            ))}
            <Button
              variant="secondary"
              wide
              disabled={action.busy}
              onClick={() => {
                setChoosing(null);
                open(choosing, 'alone');
              }}
            >
              {r.alone}
            </Button>
          </div>
        </Sheet>
      ) : null}
      {another && session.subjectId ? (
        <AnotherDish
          subjectId={session.subjectId}
          skip={new Set(session.dishes.map((d) => d.id))}
          busy={action.busy}
          onPick={(dish) => {
            setAnother(false);
            open(dish);
          }}
          onClose={() => setAnother(false)}
        />
      ) : null}
    </div>
  );
}

function AnotherDish({
  subjectId,
  skip,
  busy,
  onPick,
  onClose,
}: {
  subjectId: string;
  skip: ReadonlySet<string>;
  busy: boolean;
  onPick: (dish: { id: string; name: string }) => void;
  onClose: () => void;
}) {
  const syllabus = useQuery({
    queryKey: ['syllabus', subjectId],
    queryFn: () =>
      apiJson<{ dishes: { id: string; name: string; archived: boolean }[] }>(
        `/api/academic/subjects/${subjectId}/syllabus`,
      ),
  });
  const choices = (syllabus.data?.dishes ?? []).filter((d) => !d.archived && !skip.has(d.id));
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={r.anotherTitle}
      description={r.anotherLead}
    >
      {syllabus.isPending ? (
        <LoadingList rows={3} label={r.loading} />
      ) : syllabus.error ? (
        <ErrorState
          title={navigator.onLine ? r.unreachable : t.app.offlineAction}
          onRetry={() => void syllabus.refetch()}
          retryLabel={t.app.retry}
        />
      ) : choices.length === 0 ? (
        <EmptyState title={r.anotherEmpty} />
      ) : (
        <div className="flex flex-col gap-2">
          {choices.map((d) => (
            <Button
              key={d.id}
              variant="secondary"
              wide
              disabled={busy}
              onClick={() => onPick({ id: d.id, name: d.name })}
            >
              {r.start(d.name)}
            </Button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
