// Review and marking (J7), for the professors who teach a batch. The queue lists submitted records,
// oldest first, filterable by session, dish and student; the panel shows one record with the review
// form beside it. Signing off opens the next record, so a class is marked in one pass; on a laptop
// Ctrl + Enter signs off. A signed-off review changes only with a reason and a fresh passkey or code
// check (J7.5). Loaded when first opened.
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
  Tabs,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type KeyboardEvent } from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { ApiError, apiJson, type Bootstrap, type Me } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { m } from '../messages-marking.ts';
import { t } from '../messages.ts';
import { offlineFirst } from '../offline/sync.ts';
import { BackLink } from '../back-link.tsx';
import { Shell } from '../shell.tsx';
import { ReadOnly, ReviewCard, type RecordData, type Review, type Unit } from './record.tsx';
import { ShowcaseCard } from '../showcase.tsx';
import { dateLabel } from '../dates.ts';

type Status = 'to_review' | 'reviewed';
interface QueueItem {
  id: string;
  studentName: string;
  urn: string | null;
  dishName: string;
  scheduledOn: string;
  sheetNo: number;
  isLate: boolean;
  review: {
    status: string;
    rating: number | null;
    marksAwarded: number | null;
    marksMax: number | null;
  } | null;
}
interface QueuePage {
  items: QueueItem[];
  next: string | null;
}
interface Options {
  capped: boolean;
  sessions: { id: string; scheduledOn: string; batchName: string }[];
  dishes: { id: string; name: string }[];
  students: { id: string; name: string }[];
}
interface Filters {
  sessionId: string;
  dishId: string;
  studentId: string;
}
interface ReviewData {
  review: Review | null;
  marking: { enabled: boolean; marksMax: number };
}

const queuePath = (status: Status, filters: Partial<Filters>, cursor?: string) => {
  const query = new URLSearchParams({ status });
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  if (cursor) query.set('cursor', cursor);
  return `/api/reviews?${query.toString()}`;
};

export default function ReviewsScreen({ data, me, id }: { data: Bootstrap; me: Me; id?: string }) {
  return (
    <Shell data={data} me={me} active="reviews">
      {id ? <Panel key={id} id={id} /> : <Queue />}
    </Shell>
  );
}

function Queue() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>('to_review');
  const [filters, setFilters] = useState<Filters>({ sessionId: '', dishId: '', studentId: '' });
  const options = useQuery({
    queryKey: ['reviews', 'filters'],
    queryFn: () => apiJson<Options>('/api/reviews/filters'),
  });
  const query = useInfiniteQuery({
    queryKey: ['reviews', status, filters],
    queryFn: ({ pageParam }) => apiJson<QueuePage>(queuePath(status, filters, pageParam)),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const filtering = Object.values(filters).some(Boolean);
  const choose = (key: keyof Filters, label: string, list: { value: string; label: string }[]) => (
    <SelectField
      label={label}
      value={filters[key]}
      onChange={(e) => setFilters((all) => ({ ...all, [key]: e.target.value }))}
      options={[{ value: '', label: m.queue.all }, ...list]}
    />
  );
  const list = (
    <ListStates
      labels={{ ...m.queue, noMatch: m.queue.noMatch }}
      searching={filtering}
      query={{
        isPending: query.isPending,
        error: query.error,
        data: query.data?.pages.flatMap((p) => p.items),
        refetch: query.refetch,
      }}
      empty={
        <EmptyState title={m.queue.emptyTitle}>
          {status === 'to_review' ? m.queue.empty : m.queue.emptyReviewed}
        </EmptyState>
      }
    >
      {(rows) => (
        <Card className="px-4">
          <ul>
            {rows.map((row) => (
              <li key={row.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  onClick={() => void navigate({ to: `/reviews/${row.id}` })}
                  className="flex min-h-14 w-full flex-wrap items-center justify-between gap-2 py-2.5 text-left"
                >
                  <span className="flex flex-col">
                    <span className="font-semibold">
                      {row.studentName}
                      {row.urn ? (
                        <span className="font-normal text-text-muted"> · {row.urn}</span>
                      ) : null}
                    </span>
                    <span className="text-sm text-text-muted">
                      {row.dishName} · {dateLabel(row.scheduledOn)} · {m.queue.sheet(row.sheetNo)}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    {row.isLate ? <Badge tone="warning">{m.queue.late}</Badge> : null}
                    {row.review?.status === 'draft' ? <Badge>{m.queue.draft}</Badge> : null}
                    {row.review?.rating ? <span>{m.queue.stars(row.review.rating)}</span> : null}
                    {row.review?.marksAwarded !== null &&
                    row.review?.marksAwarded !== undefined &&
                    row.review.marksMax !== null ? (
                      <span>{m.queue.marks(row.review.marksAwarded, row.review.marksMax)}</span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </ListStates>
  );
  return (
    <>
      <PageHeader title={m.queue.title}>{m.queue.lead}</PageHeader>
      {options.data ? (
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {choose(
            'sessionId',
            m.queue.session,
            options.data.sessions.map((s) => ({
              value: s.id,
              label: `${dateLabel(s.scheduledOn)} · ${s.batchName}`,
            })),
          )}
          {choose(
            'dishId',
            m.queue.dish,
            options.data.dishes.map((d) => ({ value: d.id, label: d.name })),
          )}
          {choose(
            'studentId',
            m.queue.student,
            options.data.students.map((s) => ({ value: s.id, label: s.name })),
          )}
          {options.data.capped ? (
            <p className="text-sm text-text-muted sm:col-span-3">{m.queue.capped}</p>
          ) : null}
        </div>
      ) : null}
      <Tabs
        value={status}
        onValueChange={(value) => setStatus(value === 'reviewed' ? 'reviewed' : 'to_review')}
        items={[
          {
            value: 'to_review',
            label: m.queue.toReview,
            content: status === 'to_review' ? list : null,
          },
          {
            value: 'reviewed',
            label: m.queue.reviewed,
            content: status === 'reviewed' ? list : null,
          },
        ]}
      />
      {query.hasNextPage ? (
        <Button
          variant="secondary"
          className="mt-3"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {m.queue.more}
        </Button>
      ) : null}
    </>
  );
}

function Panel({ id }: { id: string }) {
  const record = useQuery({
    queryKey: ['record', id],
    queryFn: () => apiJson<RecordData>(`/api/records/${id}`),
  });
  const units = useQuery({
    ...offlineFirst<Unit[]>(['catalogue', 'units'], '/api/catalogue/units'),
    staleTime: 600_000,
  });
  const review = useQuery({
    queryKey: ['review', id],
    queryFn: () => apiJson<ReviewData>(`/api/records/${id}/review`),
  });
  // Kept here: the form starts again when someone else changed the review, and a notice outlives it.
  // Its own save does not start it again: what is typed meanwhile stays.
  const [notice, setNotice] = useState<string>();
  const [round, setRound] = useState(0);
  const failed = record.error ?? review.error ?? units.error;
  let body;
  if (failed instanceof ApiError && failed.status === 404)
    body = <EmptyState title={m.panel.notFound} />;
  else if (failed instanceof ApiError && failed.status === 403)
    body = <NoPermissionState title={m.queue.noPermission} />;
  else if (failed)
    body = (
      <ErrorState
        title={navigator.onLine ? m.panel.unreachable : t.app.offlineAction}
        onRetry={() => void Promise.all([record.refetch(), review.refetch(), units.refetch()])}
        retryLabel={t.app.retry}
      />
    );
  else if (!record.data || !review.data || !units.data)
    body = <LoadingList rows={5} label={m.panel.loading} />;
  else
    body = (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start">
        <ReadOnly record={record.data} units={units.data} showReview={false} />
        <div className="flex flex-col gap-5">
          <ReviewForm
            key={`${record.data.id}:${round}`}
            record={record.data}
            data={review.data}
            notice={notice}
            setNotice={setNotice}
            startAgain={() => setRound((n) => n + 1)}
          />
          {/* J11.1: a reviewed record can join the showcase. */}
          <ShowcaseCard key={record.data.status} recordId={record.data.id} />
        </div>
      </div>
    );
  return (
    <>
      <BackLink to="/reviews" label={m.panel.back} />
      <PageHeader
        eyebrow={
          record.data ? `${record.data.dishName} · ${dateLabel(record.data.recordOn)}` : undefined
        }
        title={m.panel.title}
      />
      {body}
    </>
  );
}

/** A review's values as its form holds them. */
const typed = (review: Review | null) => ({
  rating: review?.rating ? String(review.rating) : '',
  marks:
    review?.marksAwarded === null || review?.marksAwarded === undefined
      ? ''
      : String(review.marksAwarded),
  feedback: review?.feedback ?? '',
});

function ReviewForm({
  record,
  data,
  notice,
  setNotice,
  startAgain,
}: {
  record: RecordData;
  data: ReviewData;
  notice: string | undefined;
  setNotice: (notice: string | undefined) => void;
  startAgain: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const existing = data.review;
  const signedOff = existing?.status === 'signed_off';
  // Signing off asks once per marking run (ADR-0018); changing a signed-off review asks every time.
  const recheck = useRecheck(signedOff ? undefined : m.panel.recheck);
  const action = useAction(recheck);
  const [changing, setChanging] = useState(false);
  // The review this form started from or last saved, not the newest one read in the background: a
  // colleague's change since is not overwritten (audit A25).
  const [base, setBase] = useState(existing);
  const [rating, setRating] = useState(typed(existing).rating);
  const [marks, setMarks] = useState(typed(existing).marks);
  const [feedback, setFeedback] = useState(typed(existing).feedback);
  const from = typed(base);
  // Nothing typed yet: a newer review simply shows.
  if (
    existing &&
    existing.version > (base?.version ?? 0) &&
    rating === from.rating &&
    marks === from.marks &&
    feedback === from.feedback
  ) {
    const now = typed(existing);
    setBase(existing);
    setRating(now.rating);
    setMarks(now.marks);
    setFeedback(now.feedback);
  }
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [note, setNote] = useState('');
  const marking = data.marking;
  // A review already marked keeps the scale it was marked on (audit A9).
  const marksMax = existing?.marksMax ?? marking.marksMax;

  const values = () => ({
    rating: marking.enabled && rating ? Number(rating) : null,
    marksAwarded: marking.enabled && marks !== '' ? Number(marks) : null,
    feedback,
    version: base?.version ?? null,
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['review', record.id] }),
      queryClient.invalidateQueries({ queryKey: ['record', record.id] }),
      queryClient.invalidateQueries({ queryKey: ['reviews'] }),
    ]);
  // The next record waiting, oldest first; the queue when none is left.
  const next = async () => {
    await queryClient.invalidateQueries({ queryKey: ['reviews'] });
    const waiting = await apiJson<QueuePage>(queuePath('to_review', {}));
    const following = waiting.items.find((i) => i.id !== record.id);
    await navigate({ to: following ? `/reviews/${following.id}` : '/reviews' });
  };
  /** Sends a save; changed by someone else since, the panel shows the review as it is now. */
  const send = async (path: string, method: 'PUT' | 'POST', body: object) => {
    setNotice(undefined);
    try {
      const saved = await apiJson<ReviewData>(path, method, body);
      setBase(saved.review);
      return true;
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'stale')) throw error;
      setNotice(error.message);
      await refresh();
      startAgain();
      return false;
    }
  };
  const save = (signOff: boolean) =>
    action.run(async () => {
      const done = signOff
        ? await send(`/api/records/${record.id}/review/sign-off`, 'POST', values())
        : await send(`/api/records/${record.id}/review`, 'PUT', values());
      if (!done) return;
      if (signOff) await next();
      else {
        setNotice(m.panel.saved);
        await refresh();
      }
    });
  const amend = () =>
    action.run(async () => {
      if (!(await send(`/api/records/${record.id}/review/amend`, 'POST', { ...values(), reason })))
        return;
      setChanging(false);
      await refresh();
    });
  const giveBack = () =>
    action.run(async () => {
      await apiJson(`/api/records/${record.id}/return`, 'POST', { note });
      setReturning(false);
      await next();
    });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const inForm = e.target instanceof Node && e.currentTarget.contains(e.target);
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key === 'Enter' &&
      inForm &&
      !returning &&
      !signedOff &&
      !action.busy
    ) {
      e.preventDefault();
      void save(true);
    }
  };

  if (record.status === 'draft')
    return (
      <Card className="flex flex-col gap-3 p-5">
        <p>{m.panel.draftRecord}</p>
      </Card>
    );
  const fields = (
    <>
      {marking.enabled ? (
        <>
          <SelectField
            label={m.panel.rating}
            value={rating}
            onChange={(e) => setRating(e.target.value)}
            error={action.issues.rating}
            options={[
              { value: '', label: m.panel.noRating },
              ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: m.panel.ratingOption(n) })),
            ]}
          />
          <TextField
            label={m.panel.marks(marksMax)}
            description={m.panel.marksHint}
            type="number"
            inputMode="decimal"
            min={0}
            max={marksMax}
            step={0.5}
            value={marks}
            error={action.issues.marksAwarded}
            onChange={(e) => setMarks(e.target.value)}
          />
        </>
      ) : (
        <p className="text-sm text-text-muted">{m.panel.markingOff}</p>
      )}
      <TextAreaField
        mono={false}
        label={m.panel.feedback}
        description={m.panel.feedbackHint}
        value={feedback}
        maxLength={4000}
        error={action.issues.feedback}
        onChange={(e) => setFeedback(e.target.value)}
      />
    </>
  );
  return (
    <>
      {recheck.sheet}
      <Card className="flex flex-col gap-4 p-5" onKeyDown={onKeyDown}>
        <Notice>{notice}</Notice>
        <Problem>{action.error}</Problem>
        {signedOff && existing && !changing ? (
          <>
            <ReviewCard review={existing} />
            <Button variant="secondary" onClick={() => setChanging(true)}>
              {m.panel.change}
            </Button>
          </>
        ) : null}
        {signedOff && changing ? (
          <>
            {fields}
            <TextField
              label={m.panel.reason}
              description={m.panel.reasonHint}
              value={reason}
              maxLength={500}
              error={action.issues.reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button loading={action.busy} onClick={() => void amend()}>
                {m.panel.saveChange}
              </Button>
              <Button variant="ghost" onClick={() => setChanging(false)}>
                {m.panel.cancel}
              </Button>
            </div>
          </>
        ) : null}
        {signedOff ? null : (
          <>
            {fields}
            <div className="flex flex-wrap gap-2">
              <Button loading={action.busy} onClick={() => void save(true)}>
                {m.panel.signOffNext}
              </Button>
              <Button variant="secondary" disabled={action.busy} onClick={() => void save(false)}>
                {m.panel.save}
              </Button>
              <Button variant="ghost" disabled={action.busy} onClick={() => setReturning(true)}>
                {m.panel.returnAction}
              </Button>
            </div>
            <p className="hidden text-xs text-text-muted lg:block">{m.panel.shortcut}</p>
          </>
        )}
      </Card>
      <Sheet
        open={returning}
        onOpenChange={setReturning}
        title={m.panel.returnTitle}
        description={m.panel.returnLead}
      >
        <div className="flex flex-col gap-3">
          <Problem>{action.error}</Problem>
          <TextAreaField
            mono={false}
            label={m.panel.note}
            value={note}
            maxLength={2000}
            error={action.issues.note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            wide
            loading={action.busy}
            disabled={!note.trim()}
            onClick={() => void giveBack()}
          >
            {m.panel.returnConfirm}
          </Button>
        </div>
      </Sheet>
    </>
  );
}
