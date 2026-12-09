// My records (Kishan, 9 Dec 2026): every record of the student's, newest first, with its status
// and, once signed off, its rating and marks. A tab narrows it to what needs doing. Opens offline
// from the last copy. Loaded when first opened.
import { Badge, Card, EmptyState, PageHeader, StatusPill, Tabs } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import type { Bootstrap, Me } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { ListStates } from '../list-states.tsx';
import { mr } from '../messages-my-records.ts';
import { offlineFirst } from '../offline/sync.ts';
import { Shell } from '../shell.tsx';

export type RecordStatus = 'draft' | 'submitted' | 'reviewed';
export type Filter = 'all' | 'toFinish' | 'waiting' | 'reviewed';

interface Mine {
  id: string;
  sheetNo: number;
  dishName: string;
  recordOn: string;
  subject: string | null;
  status: RecordStatus;
  late: boolean;
  returned: boolean;
  /** Rating and marks are absent when the college hides them. */
  review: { rating?: number | null; marksAwarded?: number | null; marksMax?: number | null } | null;
}

const SHOWS: Record<Filter, (r: Mine) => boolean> = {
  all: () => true,
  toFinish: (r) => r.status === 'draft',
  waiting: (r) => r.status === 'submitted',
  reviewed: (r) => r.status === 'reviewed',
};
const FILTERS: Filter[] = ['all', 'toFinish', 'waiting', 'reviewed'];
const isFilter = (value: string): value is Filter => FILTERS.some((f) => f === value);

export default function MyRecordsScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const query = useQuery(offlineFirst<Mine[]>(['records', 'mine'], '/api/records/mine'));
  const list = (
    <ListStates
      labels={mr}
      query={{
        isPending: query.isPending,
        error: query.error,
        data: query.data?.filter(SHOWS[filter]),
        refetch: query.refetch,
      }}
      empty={
        filter === 'all' ? (
          <EmptyState title={mr.emptyTitle}>{mr.empty}</EmptyState>
        ) : (
          <EmptyState title={mr.emptyFilter} />
        )
      }
    >
      {(rows) => (
        <Card className="px-4">
          <ul>
            {rows.map((row) => (
              <li key={row.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  onClick={() => void navigate({ to: `/records/${row.id}` })}
                  className="flex min-h-14 w-full flex-wrap items-center justify-between gap-2 py-2.5 text-left"
                >
                  <span className="flex flex-col">
                    <span className="font-semibold">{row.dishName}</span>
                    <span className="text-sm text-text-muted">
                      {[mr.sheet(row.sheetNo), dateLabel(row.recordOn), row.subject]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    {row.returned ? <Badge tone="warning">{mr.returned}</Badge> : null}
                    {row.late ? <Badge tone="warning">{mr.late}</Badge> : null}
                    {row.review?.rating ? <span>{mr.stars(row.review.rating)}</span> : null}
                    {typeof row.review?.marksAwarded === 'number' &&
                    typeof row.review.marksMax === 'number' ? (
                      <span>{mr.marks(row.review.marksAwarded, row.review.marksMax)}</span>
                    ) : null}
                    <StatusPill status={row.status} label={mr.status[row.status]} />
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
    <Shell data={data} me={me} active="records">
      <PageHeader title={mr.title}>{mr.lead}</PageHeader>
      <Tabs
        value={filter}
        onValueChange={(value) => setFilter(isFilter(value) ? value : 'all')}
        items={FILTERS.map((key) => ({
          value: key,
          label: mr.filters[key],
          content: filter === key ? list : null,
        }))}
      />
    </Shell>
  );
}
