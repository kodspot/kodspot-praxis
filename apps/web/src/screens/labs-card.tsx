// The college's labs (Phase 15d/15g), for whoever runs the academic structure: add, rename by
// archiving and adding, and each lab's screens, paired once with a one-time code (Kishan, 15 Dec
// 2026: a display-only sign-in for the lab's own computer).
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  Sheet,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { apiJson } from '../api.ts';
import { s } from '../messages-sessions.ts';
import { t } from '../messages.ts';
import { saveFile } from '../save-file.ts';

interface Lab {
  id: string;
  name: string;
  status: string;
}
interface Screen {
  id: string;
  name: string;
  paired: boolean;
  pairExpiresAt: string | null;
  lastSeenAt: string | null;
  revoked: boolean;
}

const time = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

export function LabsCard() {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<Lab>();
  const [replacing, setReplacing] = useState<Lab>();
  const [notice, setNotice] = useState<string>();
  const labs = useQuery({
    queryKey: ['labs', 'all'],
    queryFn: () => apiJson<Lab[]>('/api/labs?archived=include'),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['labs'] });
  return (
    <Card className="mt-6 flex flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{s.labs.title}</h2>
      <p className="text-sm text-text-muted">{s.labs.lead}</p>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {labs.error ? (
        <ErrorState
          title={navigator.onLine ? s.labs.unreachable : t.app.offlineAction}
          onRetry={() => void labs.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !labs.data ? (
        <LoadingList rows={2} label={s.labs.loading} />
      ) : labs.data.length === 0 ? (
        <EmptyState title={s.labs.empty} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {labs.data.map((lab) => (
            <li key={lab.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex items-center gap-2 font-semibold">
                {lab.name}
                {lab.status === 'archived' ? <Badge tone="neutral">{s.labs.archived}</Badge> : null}
              </span>
              <span className="flex flex-wrap gap-1">
                {lab.status === 'active' ? (
                  <>
                    <Button
                      aria-label={s.labs.posterOf(lab.name)}
                      loading={action.busy}
                      onClick={() =>
                        void action.run(() =>
                          saveFile(
                            `/api/labs/${lab.id}/poster`,
                            `attendance-poster-${lab.name}.pdf`,
                            s.labs.posterNotSaved,
                          ),
                        )
                      }
                    >
                      {s.labs.poster}
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={s.labs.replaceOf(lab.name)}
                      onClick={() => setReplacing(lab)}
                    >
                      {s.labs.replace}
                    </Button>
                  </>
                ) : null}
                {/* An archived lab's screens can still be switched off. */}
                <Button
                  variant="secondary"
                  aria-label={s.labs.screensOf(lab.name)}
                  onClick={() => setOpen(lab)}
                >
                  {s.labs.screens}
                </Button>
                <Button
                  variant="ghost"
                  aria-label={
                    lab.status === 'active'
                      ? s.labs.archiveOf(lab.name)
                      : s.labs.restoreOf(lab.name)
                  }
                  onClick={() =>
                    void action.run(async () => {
                      await apiJson(`/api/labs/${lab.id}`, 'PATCH', {
                        status: lab.status === 'active' ? 'archived' : 'active',
                      });
                      await refresh();
                    })
                  }
                >
                  {lab.status === 'active' ? s.labs.archive : s.labs.restore}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await apiJson('/api/labs', 'POST', { name });
            setName('');
            await refresh();
          });
        }}
      >
        <TextField
          className="min-w-48 flex-1"
          label={s.labs.newName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={action.issues.name}
        />
        <Button type="submit" variant="secondary" loading={action.busy} disabled={!name.trim()}>
          {s.labs.add}
        </Button>
      </form>
      {open ? <Screens lab={open} onClose={() => setOpen(undefined)} /> : null}
      {recheck.sheet}
      <Sheet
        open={!!replacing}
        onOpenChange={(o) => (o ? undefined : setReplacing(undefined))}
        title={replacing ? s.labs.replaceTitle(replacing.name) : ''}
        description={s.labs.replaceLead}
      >
        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            loading={action.busy}
            onClick={() =>
              void action.run(async () => {
                const lab = replacing;
                if (!lab) return;
                await apiJson(`/api/labs/${lab.id}/poster/replace`, 'POST');
                setReplacing(undefined);
                setNotice(s.labs.replaced(lab.name));
              })
            }
          >
            {s.labs.replaceAction}
          </Button>
          <Button variant="ghost" onClick={() => setReplacing(undefined)}>
            {s.labs.cancel}
          </Button>
        </div>
      </Sheet>
    </Card>
  );
}

/** A lab's screens: add one (its one-time code shows once), and switch one off. */
function Screens({ lab, onClose }: { lab: Lab; onClose: () => void }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [name, setName] = useState('');
  const [made, setMade] = useState<{ pairCode: string; pairExpiresAt: string }>();
  const screens = useQuery({
    queryKey: ['labs', lab.id, 'screens'],
    queryFn: () => apiJson<Screen[]>(`/api/labs/${lab.id}/screens`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['labs', lab.id, 'screens'] });
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={s.labs.screensOf(lab.name)}
      description={s.labs.screensLead}
    >
      <div className="flex flex-col gap-4">
        <Problem>{action.error}</Problem>
        {made ? (
          <div role="status" className="flex flex-col gap-1 rounded-md bg-accent-soft p-4">
            <span className="text-sm">
              {s.labs.codeLead(`${window.location.origin}/lab-screen`)}
            </span>
            <span className="font-mono text-3xl font-semibold tracking-[0.2em]">
              {made.pairCode}
            </span>
            <span className="text-sm text-text-muted">
              {s.labs.codeUntil(time(made.pairExpiresAt))}
            </span>
          </div>
        ) : null}
        {screens.error ? (
          <ErrorState
            title={navigator.onLine ? s.labs.unreachable : t.app.offlineAction}
            onRetry={() => void screens.refetch()}
            retryLabel={t.app.retry}
          />
        ) : !screens.data ? (
          <LoadingList rows={2} label={s.labs.loading} />
        ) : screens.data.length === 0 ? (
          <p className="text-text-muted">{s.labs.noScreens}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {screens.data.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex flex-col">
                  <span className="font-semibold">{x.name}</span>
                  <span className="text-sm text-text-muted">
                    {x.revoked
                      ? s.labs.off
                      : x.paired
                        ? s.labs.seen(x.lastSeenAt ? time(x.lastSeenAt) : '')
                        : x.pairExpiresAt && Date.parse(x.pairExpiresAt) > Date.now()
                          ? s.labs.waiting(time(x.pairExpiresAt))
                          : s.labs.expired}
                  </span>
                </span>
                {x.revoked ? null : (
                  <Button
                    variant="ghost"
                    aria-label={s.labs.switchOffOf(x.name)}
                    onClick={() =>
                      void action.run(async () => {
                        await apiJson(`/api/lab-screens/${x.id}/revoke`, 'POST');
                        await refresh();
                      })
                    }
                  >
                    {s.labs.switchOff}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {lab.status === 'active' ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void action.run(async () => {
                setMade(
                  await apiJson<{ pairCode: string; pairExpiresAt: string }>(
                    `/api/labs/${lab.id}/screens`,
                    'POST',
                    { name },
                  ),
                );
                setName('');
                await refresh();
              });
            }}
          >
            <TextField
              className="min-w-48 flex-1"
              label={s.labs.screenName}
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={action.issues.name}
            />
            <Button type="submit" loading={action.busy} disabled={!name.trim()}>
              {s.labs.addScreen}
            </Button>
          </form>
        ) : (
          <p className="text-sm text-text-muted">{s.labs.archivedNote}</p>
        )}
      </div>
    </Sheet>
  );
}
