// Blocking and deleting people (J12): the section in a person's sheet, and the bar for several at
// once. More than 5 at once asks for the typed phrase, and the server for a recent passkey or code
// check, which the shared re-check sheet answers.
import { Button, Sheet, TextField } from '@praxis/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { apiJson } from '../api.ts';
import { rm } from '../messages-removal.ts';
import type { Person } from './people.tsx';

const day = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'long' }).format(new Date(iso));

/** In a person's sheet: block or delete, or undo either. */
export function RemovalSection({
  person,
  recheck,
}: {
  person: Person;
  recheck: ReturnType<typeof useRecheck>;
}) {
  const queryClient = useQueryClient();
  const action = useAction(recheck);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string>();
  const run = (url: string, message: (status?: string) => string, body?: object) =>
    void action.run(async () => {
      await apiJson(`/api/people/${person.id}/${url}`, 'POST', body ?? {});
      setReason('');
      await queryClient.invalidateQueries({ queryKey: ['people'] });
      setNotice(message());
    });
  const ready = reason.trim().length >= 3;
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-display text-lg font-semibold">{rm.title}</h3>
      <p className="text-sm text-text-muted">{rm.lead}</p>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {person.status === 'deletion_pending' ? (
        <>
          {person.deletionScheduledFor ? (
            <p className="text-sm">{rm.pending(day(person.deletionScheduledFor))}</p>
          ) : null}
          <Button loading={action.busy} onClick={() => run('restore', () => rm.restored)}>
            {rm.undo}
          </Button>
        </>
      ) : (
        <>
          {person.status === 'blocked' ? <p className="text-sm">{rm.isBlocked}</p> : null}
          <TextField
            label={rm.reason}
            description={rm.reasonHint}
            value={reason}
            maxLength={500}
            error={action.issues.reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            {person.status === 'blocked' ? (
              <Button
                variant="secondary"
                loading={action.busy}
                onClick={() => run('unblock', () => rm.unblocked)}
              >
                {rm.unblock}
              </Button>
            ) : (
              <Button
                variant="secondary"
                loading={action.busy}
                disabled={!ready}
                onClick={() => run('block', () => rm.blocked, { reason })}
              >
                {rm.block}
              </Button>
            )}
            {person.status === 'blocked' ? null : (
              // A phone lost, a session left open: no reason asked, they are not blocked.
              <Button
                variant="secondary"
                loading={action.busy}
                onClick={() => run('sessions/end', () => rm.signedOut)}
              >
                {rm.signOut}
              </Button>
            )}
            <Button
              variant="danger"
              loading={action.busy}
              disabled={!ready}
              onClick={() => {
                const when = day(new Date(Date.now() + 15 * 86_400_000).toISOString());
                run('delete', () => rm.deleted(when), { reason });
              }}
            >
              {rm.delete}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/** Several at once (J12.4). */
export function BulkSheet({
  action: kind,
  ids,
  onClose,
}: {
  action: 'block' | 'delete';
  ids: string[];
  onClose: (done: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState<string>();
  const phrase = `${kind.toUpperCase()} ${ids.length}`;
  const big = ids.length > 5;
  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onClose(done !== undefined))}
      title={kind === 'block' ? rm.bulk.titleBlock(ids.length) : rm.bulk.titleDelete(ids.length)}
    >
      <div className="flex flex-col gap-3">
        <Problem>{action.error}</Problem>
        {done ? (
          <p role="status">{done}</p>
        ) : (
          <>
            <TextField
              label={rm.reason}
              description={rm.reasonHint}
              value={reason}
              maxLength={500}
              error={action.issues.reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {big ? (
              <TextField
                label={rm.bulk.confirm(phrase)}
                description={rm.bulk.confirmHint}
                value={confirm}
                autoComplete="off"
                error={action.issues.confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            ) : null}
            <Button
              wide
              variant={kind === 'delete' ? 'danger' : 'primary'}
              loading={action.busy}
              disabled={reason.trim().length < 3 || (big && confirm.trim() !== phrase)}
              onClick={() =>
                void action.run(async () => {
                  const result = await apiJson<{ done: number; skipped: number }>(
                    '/api/people/bulk',
                    'POST',
                    { action: kind, ids, reason, ...(big ? { confirm } : {}) },
                  );
                  setDone(rm.bulk.done(result.done, result.skipped));
                  await queryClient.invalidateQueries({ queryKey: ['people'] });
                })
              }
            >
              {rm.bulk.go}
            </Button>
          </>
        )}
      </div>
      {recheck.sheet}
    </Sheet>
  );
}
