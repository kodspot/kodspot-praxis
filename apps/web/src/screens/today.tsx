// Today's sessions on the home screen (J3.2). Its own chunk, so the first load stays small.
import { Button, Card, EmptyState, ErrorState, LoadingList, SessionTicket } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CalendarDays } from 'lucide-react';
import { can, type Me } from '../api.ts';
import { s, sessionTitle } from '../messages-sessions.ts';
import { t } from '../messages.ts';
import { sessionsQuery } from '../sessions-data.ts';
import { OpenDish } from './open-dish.tsx';

/** Today's sessions (J3.2): a student's batch, or the batches a professor teaches. */
export default function Today({ me, onOpen }: { me: Me; onOpen: () => void }) {
  const navigate = useNavigate();
  const query = useQuery({ ...sessionsQuery('today'), enabled: can(me, 'sessions.read') });
  const staff = can(me, 'sessions.manage');
  if (query.isPending && can(me, 'sessions.read'))
    return <LoadingList rows={2} label={s.loading} />;
  if (query.error)
    return (
      <Card className="p-2">
        <ErrorState
          title={navigator.onLine ? s.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      </Card>
    );
  const sessions = query.data?.sessions ?? [];
  if (sessions.length === 0)
    return (
      <Card className="p-2">
        <EmptyState
          title={staff ? s.home.staffEmptyTitle : t.home.noLabTitle}
          action={
            staff ? (
              <Button variant="secondary" onClick={onOpen}>
                <CalendarDays aria-hidden className="size-4" />
                {s.home.openSessions}
              </Button>
            ) : undefined
          }
        >
          {staff ? s.home.staffEmpty : t.home.noLab}
        </EmptyState>
      </Card>
    );
  return (
    <section aria-label={s.home.title} className="flex flex-col gap-4">
      {sessions.map((x, i) => (
        <SessionTicket
          key={x.id}
          number={String(i + 1).padStart(2, '0')}
          title={sessionTitle(x)}
          when={x.startTime}
          // The lab too: two practicals a day must not look alike (16f acceptance).
          batch={x.labName ? `${x.batchName} · ${x.labName}` : x.batchName}
          dishes={x.dishes.map((d) => d.name)}
          status="open"
          statusLabel={x.kind === 'outside_activity' ? s.kinds.outside_activity : s.today}
          action={
            // A lab, or an outside activity with dishes to record (Phase 15h).
            x.kind !== 'kitchen_lab' && x.dishes.length === 0 ? undefined : can(
                me,
                'records.write',
              ) ? (
              <OpenDish session={x} />
            ) : x.canManage && x.publishState === 'published' ? (
              // The professor's way to today's practical as it happens (Phase 15f).
              <Button
                variant="secondary"
                wide
                onClick={() => void navigate({ to: `/sessions/${x.id}/live` })}
              >
                {s.home.live}
              </Button>
            ) : undefined
          }
        />
      ))}
    </section>
  );
}
