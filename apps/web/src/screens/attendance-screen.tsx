// The lab screen (Phase 15g): the attendance code, big, for the lab's screen or a professor's phone
// at an outside activity. The server makes each code and opens attendance by itself around the
// start; the screen gets only the code and how many are here, never the window's secret or anyone's
// name, so a screen left in the lab holds nothing worth forwarding.
import { Button, EmptyState, ErrorState, LoadingList, NoPermissionState } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ApiError, apiJson } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { at } from '../messages-attendance.ts';
import { t } from '../messages.ts';
import { autoNote, Shown, time } from './attendance-window.tsx';

interface Screen {
  batchName: string;
  scheduledOn: string;
  labId: string | null;
  serverTime: number;
  autoOpensAt: string | null;
  autoClosesAt: string | null;
  window: { closesAt: string; qr: string; typed: string } | null;
  present: number;
  total: number;
}

const screenOf = (sessionId: string, open = false) =>
  apiJson<Screen>(`/api/sessions/${sessionId}/attendance/screen${open ? '?open=1' : ''}`, 'POST');

export default function AttendanceScreen({
  sessionId,
  inLab = false,
}: {
  sessionId: string;
  /** Shown by a lab's screen, which follows the lab's practicals by itself. */
  inLab?: boolean;
}) {
  const screen = useQuery({
    queryKey: ['attendance', 'screen', sessionId],
    queryFn: () => screenOf(sessionId),
    // Every 2 seconds while a code may show (codes change every 5); once attendance is closed and
    // its time around the start has passed, the screen rests.
    refetchInterval: (query) => {
      const d = query.state.data;
      if (!d) return 2_000;
      const resting =
        !d.window && (d.autoClosesAt === null || d.serverTime >= Date.parse(d.autoClosesAt));
      return resting ? false : 2_000;
    },
  });
  let body;
  if (screen.error instanceof ApiError && screen.error.status === 404 && !screen.data)
    body = <EmptyState title={at.window.notFound} />;
  else if (screen.error instanceof ApiError && screen.error.status === 403)
    body = <NoPermissionState title={at.window.noPermission} />;
  else if (screen.data)
    body = (
      <Showing
        sessionId={sessionId}
        screen={screen.data}
        fetchedAt={screen.dataUpdatedAt}
        inLab={inLab}
      />
    );
  else if (screen.error)
    body = (
      <ErrorState
        title={navigator.onLine ? at.screen.unreachable : t.app.offlineAction}
        onRetry={() => void screen.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else body = <LoadingList rows={2} label={at.screen.loading} />;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-surface p-6 text-center">
      <h1 className="font-display text-4xl font-semibold">{at.screen.title}</h1>
      {body}
    </main>
  );
}

function Showing({
  sessionId,
  screen,
  fetchedAt,
  inLab,
}: {
  sessionId: string;
  screen: Screen;
  fetchedAt: number;
  inLab: boolean;
}) {
  const navigate = useNavigate();
  // A code is accepted for about 10 seconds after its step begins: one more than 5 seconds old
  // may be refused, so it is not shown until the server answers again (review, 14 Dec 2026).
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const stale = now - fetchedAt > 5_000;
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState<string>();
  const offset = screen.serverTime - Date.now();
  const note = autoNote(screen, offset);
  const { window } = screen;
  return (
    // On a wide screen (a lab's TV) the code and the count sit side by side, both in view.
    <div className="flex w-full max-w-6xl flex-col items-center gap-5 lg:flex-row lg:justify-center lg:gap-12">
      {window && stale ? (
        <p className="text-2xl font-semibold text-warning" role="alert">
          {at.screen.reconnecting}
        </p>
      ) : window ? (
        <div className="flex w-full flex-col items-center gap-3 lg:w-auto">
          <Shown qr={window.qr} typed={window.typed} large />
          <p className="text-text-muted">{at.window.closesAt(time(window.closesAt))}</p>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3">
          <p className="text-text-muted">{at.window.closed}</p>
          {note ? <p className="text-text-muted">{note}</p> : null}
          {failed ? <p className="text-danger">{failed}</p> : null}
          <Button
            size="lg"
            onClick={() =>
              void screenOf(sessionId, true)
                .then((next) => queryClient.setQueryData(['attendance', 'screen', sessionId], next))
                .catch((error: unknown) =>
                  setFailed(error instanceof ApiError ? error.message : t.app.unreachable),
                )
            }
          >
            {at.window.open}
          </Button>
        </div>
      )}
      <div className="flex flex-col items-center gap-4">
        <p className="text-lg text-text-muted">
          {screen.batchName} · {dateLabel(screen.scheduledOn)}
        </p>
        <p className="font-display text-5xl font-semibold" role="status">
          {at.screen.here(screen.present, screen.total)}
        </p>
        {stale ? <p className="text-sm text-warning">{at.screen.stale}</p> : null}
        {screen.labId && !inLab ? (
          <Button
            variant="secondary"
            onClick={() => void navigate({ to: `/labs/${screen.labId}/screen` })}
          >
            {at.screen.follow}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          onClick={() => void navigate({ to: `/sessions/${sessionId}/attendance` })}
        >
          {at.screen.leave}
        </Button>
      </div>
    </div>
  );
}
