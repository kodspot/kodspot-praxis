// A student's way into their records from today's session (J4.1, J4.5): one button per dish on the
// menu, and, when the session allows it, a dish from the subject's syllabus. Part of the today chunk.
import { Button, EmptyState, ErrorState, LoadingList, Sheet } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson } from '../api.ts';
import { offlineFirst } from '../offline/sync.ts';
import { r } from '../messages-records.ts';
import { t } from '../messages.ts';
import type { Session } from '../sessions-data.ts';

interface Started {
  id: string;
  dishId: string;
  dishName: string;
  status: string;
}

export function OpenDish({ session }: { session: Session }) {
  const navigate = useNavigate();
  const action = useAction();
  const [another, setAnother] = useState(false);
  const started = useQuery(
    offlineFirst<Started[]>(['records', session.id], `/api/records?sessionId=${session.id}`),
  );
  const open = (dishId: string) =>
    void action.run(async () => {
      const { id } = await apiJson<{ id: string }>('/api/records', 'POST', {
        sessionId: session.id,
        dishId,
      });
      await navigate({ to: '/records/$id', params: { id } });
    });
  const done = new Map((started.data ?? []).map((s) => [s.dishId, s]));
  // Records for dishes picked from the syllabus show up too.
  const extra = (started.data ?? []).filter((s) => !session.dishes.some((d) => d.id === s.dishId));
  return (
    <div className="flex flex-col gap-2">
      {[
        ...session.dishes.map((d) => ({ id: d.id, name: d.name })),
        ...extra.map((s) => ({ id: s.dishId, name: s.dishName })),
      ].map((d) => (
        <Button
          key={d.id}
          variant={done.has(d.id) ? 'secondary' : 'primary'}
          wide
          disabled={action.busy || started.isPending}
          onClick={() => open(d.id)}
        >
          {done.has(d.id) ? r.continue(d.name) : r.start(d.name)}
        </Button>
      ))}
      {session.allowAlternateDish && session.subjectId ? (
        <Button variant="ghost" wide disabled={action.busy} onClick={() => setAnother(true)}>
          {r.another}
        </Button>
      ) : null}
      <Problem>{action.error}</Problem>
      {another && session.subjectId ? (
        <AnotherDish
          subjectId={session.subjectId}
          skip={new Set(session.dishes.map((d) => d.id))}
          busy={action.busy}
          onPick={open}
          onClose={() => setAnother(false)}
        />
      ) : null}
    </div>
  );
}

function AnotherDish({
  subjectId,
  skip,
  busy,
  onPick,
  onClose,
}: {
  subjectId: string;
  skip: ReadonlySet<string>;
  busy: boolean;
  onPick: (dishId: string) => void;
  onClose: () => void;
}) {
  const syllabus = useQuery({
    queryKey: ['syllabus', subjectId],
    queryFn: () =>
      apiJson<{ dishes: { id: string; name: string; archived: boolean }[] }>(
        `/api/academic/subjects/${subjectId}/syllabus`,
      ),
  });
  const choices = (syllabus.data?.dishes ?? []).filter((d) => !d.archived && !skip.has(d.id));
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={r.anotherTitle}
      description={r.anotherLead}
    >
      {syllabus.isPending ? (
        <LoadingList rows={3} label={r.loading} />
      ) : syllabus.error ? (
        <ErrorState
          title={navigator.onLine ? r.unreachable : t.app.offlineAction}
          onRetry={() => void syllabus.refetch()}
          retryLabel={t.app.retry}
        />
      ) : choices.length === 0 ? (
        <EmptyState title={r.anotherEmpty} />
      ) : (
        <div className="flex flex-col gap-2">
          {choices.map((d) => (
            <Button
              key={d.id}
              variant="secondary"
              wide
              disabled={busy}
              onClick={() => onPick(d.id)}
            >
              {r.start(d.name)}
            </Button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
