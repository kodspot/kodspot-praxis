// The principal's dashboard (Kishan, 9 Dec 2026): where the college stands, on the home screen.
// Loaded with the home screen for whoever may read it (reports.read); counts and rates from the
// server, which works them out in the database.
import {
  Button,
  Card,
  ColumnChart,
  ErrorState,
  LoadingList,
  MeterList,
  StatTile,
} from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { apiJson, can, type Me } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { d } from '../messages-dashboard.ts';
import { LatestPhotos } from './latest-photos.tsx';
import { t } from '../messages.ts';

interface Dashboard {
  today: string;
  people: {
    students: { active: number; invited: number };
    professors: { active: number; invited: number };
    inviteProblems: number;
  };
  batches: number;
  sessionsToday: number;
  records: {
    submittedThisWeek: number;
    weeks: { weekOf: string; submitted: number }[];
    waiting: number;
    overdue: number;
    oldestWaitDays: number | null;
    reviewDaysMedian: number | null;
  };
  attendance: {
    rate: number | null;
    byBatch: { batchId: string; name: string; rate: number | null; sessions: number }[];
    low: { id: string; name: string; batch: string; rate: number; sessions: number }[];
    lowTotal: number;
  };
  dishes: { name: string; records: number }[];
}

const percent = (share: number) => `${Math.round(share * 100)}%`;
const BATCHES_SHOWN = 8;
const count = (n: number) => n.toLocaleString('en-IN');

export function DashboardSection({ me }: { me: Me }) {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiJson<Dashboard>('/api/dashboard'),
    staleTime: 60_000,
  });
  if (query.error)
    return (
      <ErrorState
        title={navigator.onLine ? d.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  if (!query.data) return <LoadingList rows={3} label={d.loading} />;
  const v = query.data;
  // Each number opens the list behind it (Phase 15f); the review queue only for reviewers.
  const reviews = can(me, 'records.review') ? () => void navigate({ to: '/reviews' }) : undefined;
  const mostCooked = Math.max(...v.dishes.map((x) => x.records), 1);
  // The batches that most need a look first; a large college's long tail stays one line.
  const batches = v.attendance.byBatch.toSorted(
    (x, y) => (x.rate ?? 2) - (y.rate ?? 2) || x.name.localeCompare(y.name),
  );
  const attention = [
    ...(v.records.overdue > 0 ? [{ key: 'overdue', text: d.overdue(v.records.overdue) }] : []),
    ...(v.people.inviteProblems > 0
      ? [{ key: 'invites', text: d.inviteProblems(v.people.inviteProblems) }]
      : []),
    ...v.attendance.low.map((s) => ({
      key: s.id,
      text: d.lowAttendance(s.name, s.batch, percent(s.rate), s.sessions),
    })),
  ];
  return (
    <section aria-labelledby="dashboard-title" className="mb-6 flex flex-col gap-4">
      <h2 id="dashboard-title" className="font-display text-xl font-semibold">
        {d.title}
      </h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label={d.students}
          value={count(v.people.students.active)}
          onOpen={() => void navigate({ to: '/people' })}
          note={
            v.people.students.invited ? d.invited(v.people.students.invited) : d.batches(v.batches)
          }
        />
        <StatTile
          label={d.professors}
          value={count(v.people.professors.active)}
          onOpen={() => void navigate({ to: '/people' })}
          note={
            v.people.professors.invited
              ? d.invited(v.people.professors.invited)
              : d.sessionsToday(v.sessionsToday)
          }
        />
        <StatTile
          label={d.recordsWeek}
          value={count(v.records.submittedThisWeek)}
          onOpen={reviews}
        />
        <StatTile
          label={d.waiting}
          value={count(v.records.waiting)}
          onOpen={reviews}
          note={
            v.records.oldestWaitDays === null ? d.noneWaiting : d.oldest(v.records.oldestWaitDays)
          }
        />
        <StatTile
          label={d.attendance}
          value={v.attendance.rate === null ? '—' : percent(v.attendance.rate)}
          // Attendance by batch, further down this page; /attendance is the students' scanner.
          onOpen={() => {
            const card = document.getElementById('attendance-by-batch');
            card?.scrollIntoView({ block: 'start' });
            card?.focus();
          }}
          note={v.attendance.rate === null ? d.noAttendance : undefined}
        />
        <StatTile
          label={d.turnaround}
          value={v.records.reviewDaysMedian === null ? '—' : String(v.records.reviewDaysMedian)}
          onOpen={reviews}
          note={v.records.reviewDaysMedian === null ? d.noReviews : d.turnaroundNote}
        />
      </div>
      <LatestPhotos />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <ColumnChart
            title={d.weeksTitle}
            tableLabel={d.weeksTable}
            columnLabel={d.weekOf}
            valueLabel={d.records}
            data={v.records.weeks.map((w) => ({
              key: w.weekOf,
              label: dateLabel(w.weekOf).slice(0, 6),
              value: w.submitted,
            }))}
          />
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <h3 className="font-display text-lg font-semibold">{d.attentionTitle}</h3>
          {attention.length === 0 ? (
            <p className="text-text-muted">{d.attentionNone}</p>
          ) : (
            <>
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {attention.map((item) => (
                  <li key={item.key}>{item.text}</li>
                ))}
              </ul>
              {v.attendance.lowTotal > v.attendance.low.length ? (
                <p className="text-sm text-text-muted">
                  {d.moreStudents(v.attendance.lowTotal - v.attendance.low.length)}
                </p>
              ) : null}
            </>
          )}
          <div className="mt-auto flex flex-wrap gap-2 pt-2">
            {/* The review queue is for reviewers; a principal without that right plans sessions. */}
            {can(me, 'records.review') ? (
              <Button variant="secondary" onClick={() => void navigate({ to: '/reviews' })}>
                {d.openReviews}
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => void navigate({ to: '/sessions' })}>
                {d.openSessions}
              </Button>
            )}
            <Button variant="ghost" onClick={() => void navigate({ to: '/people' })}>
              {d.openPeople}
            </Button>
          </div>
        </Card>
        <Card
          id="attendance-by-batch"
          tabIndex={-1}
          className="flex scroll-mt-4 flex-col gap-3 p-5 outline-none"
        >
          <h3 className="font-display text-lg font-semibold">{d.byBatchTitle}</h3>
          <p className="text-sm text-text-muted">{d.byBatchLead}</p>
          {batches.length === 0 ? (
            <p className="text-text-muted">{d.byBatchEmpty}</p>
          ) : (
            <>
              <MeterList
                items={batches.slice(0, BATCHES_SHOWN).map((b) => ({
                  key: b.batchId,
                  name: b.name,
                  share: b.rate,
                  figure: b.rate === null ? '—' : percent(b.rate),
                }))}
              />
              {batches.length > BATCHES_SHOWN ? (
                <p className="text-sm text-text-muted">
                  {d.moreBatches(batches.length - BATCHES_SHOWN)}
                </p>
              ) : null}
            </>
          )}
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <h3 className="font-display text-lg font-semibold">{d.dishesTitle}</h3>
          {v.dishes.length === 0 ? (
            <p className="text-text-muted">{d.dishesEmpty}</p>
          ) : (
            <MeterList
              items={v.dishes.map((x) => ({
                key: x.name,
                name: x.name,
                share: x.records / mostCooked,
                figure: count(x.records),
              }))}
            />
          )}
        </Card>
      </div>
    </section>
  );
}
