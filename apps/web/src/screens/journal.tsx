// The printed journal (J8), for students: choose records and a design, start the export, and
// download it when the worker has made it. Past journals stay listed; a file is kept 30 days and
// can be made again. Loaded when first opened.
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, type Bootstrap, type Me } from '../api.ts';
import { j } from '../messages-journal.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { dateLabel } from '../dates.ts';
import { firstThatFit, MAX_PHOTOS, MAX_RECORDS } from '../journal-choice.ts';

type Template = 'mise' | 'pass' | 'glasshouse';
const DESIGNS: Template[] = ['mise', 'pass', 'glasshouse'];
interface Choice {
  id: string;
  sheetNo: number;
  dishName: string;
  recordOn: string;
  status: string;
  photos: number;
}
interface Export {
  id: string;
  template: string;
  status: 'queued' | 'rendering' | 'ready' | 'failed' | 'expired';
  records: number;
  pageCount: number | null;
  byteSize: number | null;
  error: string | null;
  createdAt: string;
  expiresAt: string | null;
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

export default function JournalScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const records = useQuery({
    queryKey: ['journal', 'records'],
    queryFn: () => apiJson<{ records: Choice[] }>('/api/journal/records'),
  });
  let body;
  if (records.error instanceof ApiError && records.error.status === 403)
    body = <NoPermissionState title={j.noPermission} />;
  else if (records.error)
    body = (
      <ErrorState
        title={navigator.onLine ? j.unreachable : t.app.offlineAction}
        onRetry={() => void records.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!records.data) body = <LoadingList rows={4} label={j.loading} />;
  else if (records.data.records.length === 0)
    body = <EmptyState title={j.emptyTitle}>{j.empty}</EmptyState>;
  else body = <Builder choices={records.data.records} />;
  return (
    <Shell data={data} me={me} active="journal">
      <PageHeader title={j.title}>{j.lead}</PageHeader>
      <div className="flex flex-col gap-5">
        {body}
        <History />
      </div>
    </Shell>
  );
}

function Builder({ choices }: { choices: Choice[] }) {
  const queryClient = useQueryClient();
  const action = useAction();
  // As many as fit in one journal, records and photos (audit A33); the student changes them.
  const [chosen, setChosen] = useState<Set<string>>(() => firstThatFit(choices));
  const photos = choices.filter((c) => chosen.has(c.id)).reduce((n, c) => n + c.photos, 0);
  const tooMany = chosen.size > MAX_RECORDS || photos > MAX_PHOTOS;
  const [design, setDesign] = useState<Template>('mise');
  const toggle = (id: string) =>
    setChosen((all) => {
      const next = new Set(all);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <>
      <Card className="flex flex-col gap-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold">{j.records}</h2>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setChosen(firstThatFit(choices))}>
              {j.all}
            </Button>
            <Button variant="ghost" onClick={() => setChosen(new Set())}>
              {j.none}
            </Button>
          </div>
        </div>
        <ul className="flex flex-col">
          {choices.map((c) => (
            <li key={c.id} className="border-b border-border last:border-b-0">
              <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                <input
                  type="checkbox"
                  className="size-5 accent-accent"
                  checked={chosen.has(c.id)}
                  onChange={() => toggle(c.id)}
                />
                <span className="flex flex-1 flex-col">
                  <span className="font-medium">{j.sheet(c.sheetNo, c.dishName)}</span>
                  <span className="text-sm text-text-muted">
                    {dateLabel(c.recordOn)} · {j.photos(c.photos)}
                  </span>
                </span>
                {c.status === 'reviewed' ? <Badge tone="success">{j.reviewed}</Badge> : null}
              </label>
            </li>
          ))}
        </ul>
        <p className={`text-sm ${tooMany ? 'text-danger' : 'text-text-muted'}`}>
          {j.chosen(chosen.size)} · {j.photos(photos)} · {j.limit(MAX_RECORDS, MAX_PHOTOS)}
        </p>
      </Card>
      <Card className="flex flex-col gap-3 p-5">
        <h2 className="font-display text-lg font-semibold">{j.design}</h2>
        <div
          role="radiogroup"
          aria-label={j.design}
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          {DESIGNS.map((key) => (
            <label
              key={key}
              className={`flex cursor-pointer flex-col gap-2 rounded-md border p-3 ${
                design === key ? 'border-accent ring-2 ring-accent' : 'border-border'
              }`}
            >
              <input
                type="radio"
                name="design"
                className="sr-only"
                checked={design === key}
                onChange={() => setDesign(key)}
              />
              <img
                src={`/journal/${key}.png`}
                alt={j.preview(j.designs[key].name)}
                className="aspect-[210/297] w-full rounded-sm border border-border bg-white object-cover"
                loading="lazy"
              />
              <span className="font-semibold">{j.designs[key].name}</span>
              <span className="text-sm text-text-muted">{j.designs[key].lead}</span>
            </label>
          ))}
        </div>
      </Card>
      <Problem>{action.error}</Problem>
      <Button
        size="lg"
        loading={action.busy}
        disabled={tooMany}
        onClick={() =>
          void action.run(async () => {
            if (chosen.size === 0) {
              action.setError(j.pick);
              return;
            }
            await apiJson('/api/journal/exports', 'POST', {
              template: design,
              // In sheet order, as listed.
              recordIds: choices.filter((c) => chosen.has(c.id)).map((c) => c.id),
            });
            await queryClient.invalidateQueries({ queryKey: ['journal', 'exports'] });
          })
        }
      >
        {j.make}
      </Button>
    </>
  );
}

function History() {
  const queryClient = useQueryClient();
  const action = useAction();
  const exports = useQuery({
    queryKey: ['journal', 'exports'],
    queryFn: () => apiJson<{ exports: Export[] }>('/api/journal/exports'),
    // While one is being made, look again every few seconds.
    refetchInterval: (query) =>
      query.state.data?.exports.some((e) => e.status === 'queued' || e.status === 'rendering')
        ? 3000
        : false,
  });
  if (!exports.data || exports.error) return null;
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-display text-lg font-semibold">{j.history}</h2>
      <Problem>{action.error}</Problem>
      {exports.data.exports.length === 0 ? (
        <p className="text-sm text-text-muted">{j.historyEmpty}</p>
      ) : (
        <ul className="flex flex-col">
          {exports.data.exports.map((e) => (
            <li
              key={e.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0"
            >
              <span className="flex flex-col">
                <span className="font-medium">
                  {
                    j.designs[
                      e.template === 'pass' || e.template === 'glasshouse' ? e.template : 'mise'
                    ].name
                  }{' '}
                  · <span role="status">{j.status[e.status]}</span>
                </span>
                <span className="text-sm text-text-muted">
                  {j.details(
                    e.records,
                    e.pageCount,
                    e.byteSize ? (e.byteSize / 1_048_576).toFixed(1) : null,
                  )}{' '}
                  · {j.made(when(e.createdAt))}
                  {e.status === 'ready' && e.expiresAt ? ` · ${j.until(when(e.expiresAt))}` : ''}
                </span>
                {e.status === 'failed' && e.error ? (
                  <span className="text-sm text-danger">{e.error}</span>
                ) : null}
              </span>
              {e.status === 'ready' ? (
                <a
                  href={`/api/journal/exports/${e.id}/file`}
                  download
                  className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 font-semibold text-on-accent"
                >
                  {j.download}
                </a>
              ) : null}
              {e.status === 'failed' || e.status === 'expired' ? (
                <Button
                  variant="secondary"
                  loading={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      await apiJson(`/api/journal/exports/${e.id}/again`, 'POST');
                      await queryClient.invalidateQueries({ queryKey: ['journal', 'exports'] });
                    })
                  }
                >
                  {j.again}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
