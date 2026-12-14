// A lab's screen (Phase 15g): left open on the lab's computer, it shows the attendance code of
// whichever of today's practicals in this lab is around its start or under way, and moves to the
// next one by itself. Only practicals the signed-in staff may take attendance for.
import { EmptyState, ErrorState, LoadingList, NoPermissionState } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { ApiError, apiJson } from '../api.ts';
import { at } from '../messages-attendance.ts';
import { t } from '../messages.ts';
import AttendanceScreen from './attendance-screen.tsx';
import { time } from './attendance-window.tsx';

export default function LabScreen({ labId }: { labId: string }) {
  const now = useQuery({
    queryKey: ['labs', labId, 'now'],
    queryFn: () =>
      apiJson<{ labName: string; sessionId: string | null; startsAt: string | null }>(
        `/api/labs/${labId}/now`,
      ),
    // Once a minute: the next practical's time comes round without anyone touching the screen.
    refetchInterval: 60_000,
  });
  if (now.data?.sessionId)
    return <AttendanceScreen key={now.data.sessionId} sessionId={now.data.sessionId} inLab />;
  let body;
  if (now.error instanceof ApiError && now.error.status === 404)
    body = <EmptyState title={at.window.notFound} />;
  else if (now.error instanceof ApiError && now.error.status === 403)
    body = <NoPermissionState title={at.window.noPermission} />;
  else if (now.error)
    body = (
      <ErrorState
        title={navigator.onLine ? at.screen.unreachable : t.app.offlineAction}
        onRetry={() => void now.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!now.data) body = <LoadingList rows={2} label={at.screen.loading} />;
  else
    body = (
      <p className="text-lg text-text-muted">
        {now.data.startsAt ? at.screen.nextAt(time(now.data.startsAt)) : at.screen.nothingMore}
      </p>
    );
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-surface p-6 text-center">
      <h1 className="font-display text-4xl font-semibold">
        {now.data ? at.screen.labTitle(now.data.labName) : at.screen.title}
      </h1>
      {now.data && !now.data.sessionId ? (
        <p className="text-text-muted">{at.screen.nothingNow}</p>
      ) : null}
      {body}
    </main>
  );
}
