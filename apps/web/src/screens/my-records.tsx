// My records (Kishan, 9 Dec 2026): every record of the student's, newest first, with its status
// and, once signed off, its rating and marks. A tab narrows it to what needs doing. Opens offline
// from the last copy. Loaded when first opened.
import { Badge, Button, Card, EmptyState, PageHeader, StatusPill, Tabs } from '@praxis/ui';
import { formatRupees, wordDocument, type WordBlock } from '@praxis/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson, type Bootstrap, type Me } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { ListStates } from '../list-states.tsx';
import { mr } from '../messages-my-records.ts';
import { offlineFirst } from '../offline/sync.ts';
import { Shell } from '../shell.tsx';
import type { RecordData } from './record.tsx';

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
      {query.data && query.data.length > 0 ? (
        <WordDownload records={query.data} name={me.name} />
      ) : null}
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

/** This device's day for an instant, as YYYY-MM-DD (not the UTC day). */
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA');

/** Each item fetched, six at a time: a long course has hundreds of sheets (review, 15 Dec 2026). */
async function inSixes<T, R>(items: T[], fetchOne: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let at = 0; at < items.length; at += 6)
    out.push(...(await Promise.all(items.slice(at, at + 6).map(fetchOne))));
  return out;
}

/**
 * Every sheet of the student's as one editable Word file (Phase 15i), made on this device from
 * the records the app already shows them: a copy to change as they like, the sheets unchanged.
 */
function WordDownload({ records, name }: { records: Mine[]; name: string }) {
  const action = useAction();
  return (
    <div className="mb-4 flex flex-col items-start gap-2">
      <Button
        variant="secondary"
        loading={action.busy}
        onClick={() =>
          void action.run(async () => {
            const [units, sheets] = await Promise.all([
              apiJson<{ id: string; code: string }[]>('/api/catalogue/units'),
              inSixes(records, (r) => apiJson<RecordData>(`/api/records/${r.id}`)),
            ]);
            const code = new Map(units.map((u) => [u.id, u.code]));
            const blocks: WordBlock[] = [
              { kind: 'heading', text: mr.word.title(name), level: 1 },
              {
                kind: 'para',
                text: mr.word.made(dateLabel(localDay(new Date().toISOString()))),
                muted: true,
              },
            ];
            for (const [n, r] of sheets.toSorted((x, y) => x.sheetNo - y.sheetNo).entries()) {
              if (n > 0) blocks.push({ kind: 'page' });
              const total = r.lines.reduce((sum, l) => sum + (l.amountPaise ?? 0), 0);
              blocks.push(
                { kind: 'heading', text: mr.word.sheet(r.sheetNo, r.dishName), level: 2 },
                {
                  kind: 'para',
                  text: [
                    mr.word.meta(dateLabel(r.recordOn), r.pax),
                    r.cookingTimeMin ? mr.word.cooking(r.cookingTimeMin) : '',
                    r.temperatureC ? mr.word.temperature(r.temperatureC) : '',
                    mr.word.status[r.status] ?? r.status,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  muted: true,
                },
                {
                  kind: 'table',
                  header: mr.word.columns,
                  rows: r.lines.map((l) => [
                    l.ingredientName,
                    l.quantity === null ? '' : String(l.quantity),
                    l.unitId ? (code.get(l.unitId) ?? '') : '',
                    l.miseEnPlace ?? '',
                    l.amountPaise === null ? '' : formatRupees(l.amountPaise),
                  ]),
                },
                { kind: 'para', text: mr.word.total(formatRupees(total)) },
                { kind: 'heading', text: mr.word.method, level: 3 },
                { kind: 'para', text: r.method },
              );
              if (r.notes)
                blocks.push(
                  { kind: 'heading', text: mr.word.notes, level: 3 },
                  { kind: 'para', text: r.notes },
                );
              if (r.review?.feedback)
                blocks.push(
                  { kind: 'heading', text: mr.word.feedback, level: 3 },
                  { kind: 'para', text: r.review.feedback },
                );
              if (r.signoffName && r.submittedAt)
                blocks.push({
                  kind: 'para',
                  text: mr.word.signed(r.signoffName, dateLabel(localDay(r.submittedAt))),
                  muted: true,
                });
            }
            const url = URL.createObjectURL(
              new Blob([new Uint8Array(wordDocument(blocks))], {
                type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              }),
            );
            const link = document.createElement('a');
            link.href = url;
            link.download = `lab-records-${localDay(new Date().toISOString())}.docx`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
          })
        }
      >
        {mr.word.download}
      </Button>
      <Problem>{action.error}</Problem>
    </div>
  );
}
