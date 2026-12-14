// The lab screen (Phase 15g): the attendance code, big, for the lab's screen or a professor's phone
// at an outside activity. It opens attendance by itself around the start and shows how many are
// here, never who.
import { Button, ErrorState, LoadingList, NoPermissionState } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ApiError, apiJson } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { at } from '../messages-attendance.ts';
import { t } from '../messages.ts';
import {
  autoNote,
  Code,
  time,
  useAutoOpen,
  withOffset,
  type Roster,
  type ServerWindow,
  type Window,
} from './attendance-window.tsx';

export default function AttendanceScreen({ sessionId }: { sessionId: string }) {
  const roster = useQuery({
    queryKey: ['attendance', 'screen', sessionId],
    queryFn: async () => {
      const r = await apiJson<Omit<Roster, 'window'> & { window: ServerWindow | null }>(
        `/api/sessions/${sessionId}/attendance`,
      );
      return { ...r, window: r.window ? withOffset(r.window) : null };
    },
    // The count, and a window that closed at its time, without anyone touching the screen.
    refetchInterval: 5_000,
  });
  let body;
  if (
    roster.error instanceof ApiError &&
    (roster.error.status === 403 || roster.error.status === 404)
  )
    body = <NoPermissionState title={at.window.noPermission} />;
  else if (roster.error)
    body = (
      <ErrorState
        title={navigator.onLine ? at.screen.unreachable : t.app.offlineAction}
        onRetry={() => void roster.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!roster.data) body = <LoadingList rows={2} label={at.screen.loading} />;
  else body = <Showing roster={roster.data} />;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-surface p-6 text-center">
      <h1 className="font-display text-4xl font-semibold">{at.screen.title}</h1>
      {body}
    </main>
  );
}

function Showing({ roster }: { roster: Roster }) {
  const navigate = useNavigate();
  const [window, setWindow] = useState<Window | null>(roster.window);
  const [failed, setFailed] = useState<string>();
  // Each answer from the server (every 5 seconds) is the truth: open, or closed at its time.
  useEffect(() => setWindow(roster.window), [roster.window]);
  useAutoOpen(roster.session, window, setWindow);
  const present = roster.entries.filter(
    (e) => e.status === 'present' || e.status === 'late',
  ).length;
  const note = autoNote(roster.session);
  return (
    // On a wide screen (a lab's TV) the code and the count sit side by side, both in view.
    <div className="flex w-full max-w-6xl flex-col items-center gap-5 lg:flex-row lg:justify-center lg:gap-12">
      {window ? (
        <div className="flex w-full flex-col items-center gap-3 lg:w-auto">
          <Code window={window} large />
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
              void apiJson<ServerWindow>(
                `/api/sessions/${roster.session.id}/attendance/window`,
                'POST',
              )
                .then((w) => setWindow(withOffset(w)))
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
          {roster.session.batchName} · {dateLabel(roster.session.scheduledOn)}
        </p>
        <p className="font-display text-5xl font-semibold" role="status">
          {at.screen.here(present, roster.students.length)}
        </p>
        <Button
          variant="ghost"
          onClick={() => void navigate({ to: `/sessions/${roster.session.id}/attendance` })}
        >
          {at.screen.leave}
        </Button>
      </div>
    </div>
  );
}
