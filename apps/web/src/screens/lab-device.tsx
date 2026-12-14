// A lab's screen (Phase 15g; Kishan, 14 Dec 2026): a device in the lab, paired once with a code from
// the principal, with no staff account on it. It shows the attendance code of the lab's current
// practical and how many are here, never who, and moves on to the next practical by itself.
import { Button, EmptyState, ErrorState, LoadingList, TextField } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError, apiJson } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { at } from '../messages-attendance.ts';
import { t } from '../messages.ts';
import { Shown, time } from './attendance-window.tsx';

interface Now {
  labName: string;
  name: string;
  nextStartsAt: string | null;
  screen: {
    batchName: string;
    scheduledOn: string;
    serverTime: number;
    window: { closesAt: string; qr: string; typed: string } | null;
    present: number;
    total: number;
  } | null;
}

const unpaired = (error: unknown) => error instanceof ApiError && error.status === 401;

export default function LabDevice() {
  const now = useQuery({
    queryKey: ['lab-screen'],
    queryFn: () => apiJson<Now>('/api/lab-screen/now', 'POST'),
    // Every 2 seconds while a practical is on (codes change every 5), every 15 after a refusal or
    // failure, else once a minute.
    // Not paired (or switched off): nothing to ask until a code is typed, which asks again.
    refetchInterval: (query) =>
      unpaired(query.state.error)
        ? false
        : query.state.data?.screen
          ? 2_000
          : query.state.error
            ? 15_000
            : 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status === 401) && count < 2,
  });
  const paired = !unpaired(now.error);
  let body;
  if (!paired) body = <Pair />;
  // After a restart this device may hold the token before the current one: it is taken back once
  // the current one goes quiet (ADR-0026), so it keeps asking.
  else if (now.error instanceof ApiError && now.error.status === 409)
    body = <EmptyState title={at.screen.inUse} />;
  else if (now.data) body = <Showing now={now.data} fetchedAt={now.dataUpdatedAt} />;
  else if (now.error)
    body = (
      <ErrorState
        title={navigator.onLine ? at.screen.unreachable : t.app.offlineAction}
        onRetry={() => void now.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else body = <LoadingList rows={2} label={at.screen.loading} />;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-surface p-6 text-center">
      <h1 className="font-display text-4xl font-semibold">
        {paired && now.data ? at.screen.labTitle(now.data.labName) : at.screen.title}
      </h1>
      {body}
    </main>
  );
}

/** The one-time code from the principal, typed once on this device. */
function Pair() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex w-full max-w-sm flex-col gap-3 text-left"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setProblem(undefined);
        apiJson('/api/lab-screen/pair', 'POST', { code })
          .then(() => queryClient.invalidateQueries({ queryKey: ['lab-screen'] }))
          .catch((error: unknown) =>
            setProblem(error instanceof ApiError ? error.message : t.app.unreachable),
          )
          .finally(() => setBusy(false));
      }}
    >
      <p className="text-text-muted">{at.device.lead}</p>
      <TextField
        label={at.device.code}
        autoComplete="off"
        autoCapitalize="characters"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={problem}
      />
      <Button type="submit" size="lg" loading={busy} disabled={code.trim().length < 8}>
        {at.device.pair}
      </Button>
    </form>
  );
}

function Showing({ now, fetchedAt }: { now: Now; fetchedAt: number }) {
  // A code more than 5 seconds old may be refused: none is shown until the server answers again.
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const stale = clock - fetchedAt > 5_000;
  const { screen } = now;
  if (!screen)
    return (
      <p className="text-lg text-text-muted">
        {now.nextStartsAt ? at.screen.nextAt(time(now.nextStartsAt)) : at.screen.nothingMore}
      </p>
    );
  return (
    <div className="flex w-full max-w-6xl flex-col items-center gap-5 lg:flex-row lg:justify-center lg:gap-12">
      {screen.window && stale ? (
        <p className="text-2xl font-semibold text-warning" role="alert">
          {at.screen.reconnecting}
        </p>
      ) : screen.window ? (
        <div className="flex w-full flex-col items-center gap-3 lg:w-auto">
          <Shown qr={screen.window.qr} typed={screen.window.typed} large />
          <p className="text-text-muted">{at.window.closesAt(time(screen.window.closesAt))}</p>
        </div>
      ) : (
        <p className="text-text-muted">{at.window.closed}</p>
      )}
      <div className="flex flex-col items-center gap-4">
        <p className="text-lg text-text-muted">
          {screen.batchName} · {dateLabel(screen.scheduledOn)}
        </p>
        <p className="font-display text-5xl font-semibold" role="status">
          {at.screen.here(screen.present, screen.total)}
        </p>
      </div>
    </div>
  );
}
