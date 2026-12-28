// Announcements, for the principal (J10.1, J10.3): publish to everyone, a role or a batch, then see
// how many have read each and who. Recipients read them in their inbox.
import { uuidv7 } from '@praxis/shared';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  SelectField,
  Sheet,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { an } from '../messages-announcements.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';

interface Announcement {
  id: string;
  title: string;
  body: string;
  audience: { type: string; name: string | null };
  publishedAt: string;
  recipients: number;
  read: number;
}
interface Detail extends Announcement {
  readers: { id: string; name: string; role: string | null; readAt: string | null }[];
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

export default function AnnouncementsScreen({
  data,
  me,
  id,
}: {
  data: Bootstrap;
  me: Me;
  id: string | undefined;
}) {
  return (
    <Shell data={data} me={me} active="announcements">
      {id ? <One id={id} /> : <All me={me} />}
    </Shell>
  );
}

function All({ me }: { me: Me }) {
  const navigate = useNavigate();
  const [writing, setWriting] = useState(false);
  const list = useQuery({
    queryKey: ['announcements'],
    queryFn: () => apiJson<{ items: Announcement[]; capped: boolean }>('/api/announcements'),
  });
  return (
    <>
      <PageHeader
        title={an.list.title}
        action={
          // Only for those who may publish (acceptance, 14 Dec 2026: a student saw it).
          can(me, 'announcements.publish') ? (
            <Button onClick={() => setWriting(true)}>{an.list.write}</Button>
          ) : undefined
        }
      >
        {an.list.lead}
      </PageHeader>
      <ListStates
        labels={an.list}
        query={{
          isPending: list.isPending,
          error: list.error,
          data: list.data?.items,
          refetch: list.refetch,
        }}
        empty={<EmptyState title={an.list.emptyTitle}>{an.list.empty}</EmptyState>}
      >
        {(rows) => (
          <Card className="px-4">
            <ul>
              {rows.map((a) => (
                <li key={a.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    className="flex w-full flex-col gap-1 py-3 text-left"
                    onClick={() => void navigate({ to: `/announcements/${a.id}` })}
                  >
                    <span className="font-medium">{a.title}</span>
                    <span className="text-sm text-text-muted">
                      {an.list.to(a.audience.name ?? an.list.everyone)} · {when(a.publishedAt)}
                    </span>
                    <span className="text-sm">{an.list.readCount(a.read, a.recipients)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </ListStates>
      {list.data?.capped ? <p className="mt-3 text-sm text-text-muted">{an.list.capped}</p> : null}
      {writing ? <Compose onClose={() => setWriting(false)} /> : null}
    </>
  );
}

function Compose({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [type, setType] = useState<'everyone' | 'role' | 'batch'>('everyone');
  const [pick, setPick] = useState('');
  const [done, setDone] = useState<string>();
  // Made when the form opens: Publish pressed again after a lost answer publishes once (A77).
  const [clientId] = useState(() => uuidv7());
  const audiences = useQuery({
    queryKey: ['announcements', 'audiences'],
    queryFn: () =>
      apiJson<{ roles: { id: string; name: string }[]; batches: { id: string; name: string }[] }>(
        '/api/announcements/audiences',
      ),
  });
  const choices = type === 'role' ? audiences.data?.roles : audiences.data?.batches;
  const ready =
    title.trim().length > 0 && body.trim().length > 0 && (type === 'everyone' || pick !== '');
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())} title={an.compose.title}>
      <div className="flex flex-col gap-3">
        <Problem>{action.error}</Problem>
        {done ? (
          <p role="status">{done}</p>
        ) : (
          <>
            <TextField
              label={an.compose.heading}
              value={title}
              maxLength={120}
              error={action.issues.title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <TextAreaField
              mono={false}
              label={an.compose.body}
              description={an.compose.bodyHint}
              value={body}
              maxLength={2000}
              rows={6}
              error={action.issues.body}
              onChange={(e) => setBody(e.target.value)}
            />
            <SelectField
              label={an.compose.audience}
              value={type}
              onChange={(e) => {
                const next = e.target.value;
                if (next === 'everyone' || next === 'role' || next === 'batch') setType(next);
                setPick('');
              }}
              options={[
                { value: 'everyone', label: an.compose.everyone },
                { value: 'role', label: an.compose.role },
                { value: 'batch', label: an.compose.batch },
              ]}
            />
            {type === 'everyone' ? null : audiences.error ? (
              <ErrorState
                title={navigator.onLine ? an.list.unreachable : t.app.offlineAction}
                onRetry={() => void audiences.refetch()}
                retryLabel={t.app.retry}
              />
            ) : !choices ? (
              <LoadingList rows={1} label={an.list.loading} />
            ) : type === 'batch' && choices.length === 0 ? (
              <p className="text-sm text-text-muted">{an.compose.noBatches}</p>
            ) : (
              <SelectField
                label={type === 'role' ? an.compose.pickRole : an.compose.pickBatch}
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                options={[
                  { value: '', label: '' },
                  ...choices.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
            )}
            <Button
              wide
              loading={action.busy}
              disabled={!ready}
              onClick={() =>
                void action.run(async () => {
                  const published = await apiJson<Announcement>('/api/announcements', 'POST', {
                    clientId,
                    title,
                    body,
                    audience:
                      type === 'everyone'
                        ? { type }
                        : type === 'role'
                          ? { type, roleId: pick }
                          : { type, batchId: pick },
                  });
                  setDone(an.compose.published(published.recipients));
                  await queryClient.invalidateQueries({ queryKey: ['announcements'] });
                })
              }
            >
              {an.compose.publish}
            </Button>
          </>
        )}
      </div>
    </Sheet>
  );
}

function One({ id }: { id: string }) {
  const navigate = useNavigate();
  const one = useQuery({
    queryKey: ['announcements', id],
    queryFn: () => apiJson<Detail>(`/api/announcements/${id}`),
  });
  const back = (
    <Button variant="ghost" onClick={() => void navigate({ to: '/announcements' })}>
      {an.detail.back}
    </Button>
  );
  const state =
    one.error instanceof ApiError && one.error.status === 403 ? (
      <NoPermissionState title={an.list.noPermission} />
    ) : one.error instanceof ApiError && one.error.status === 404 ? (
      <EmptyState title={an.detail.notFound}>{back}</EmptyState>
    ) : one.error ? (
      <ErrorState
        title={navigator.onLine ? an.list.unreachable : t.app.offlineAction}
        onRetry={() => void one.refetch()}
        retryLabel={t.app.retry}
      />
    ) : one.data ? null : (
      <LoadingList rows={4} label={an.detail.loading} />
    );
  if (state || !one.data)
    return (
      <>
        <PageHeader title={an.list.title} />
        {state}
      </>
    );
  const a = one.data;
  return (
    <>
      <PageHeader
        eyebrow={`${an.list.to(a.audience.name ?? an.list.everyone)} · ${when(a.publishedAt)}`}
        title={a.title}
        action={back}
      />
      <Card className="flex flex-col gap-4 p-5">
        <p className="whitespace-pre-wrap">{a.body}</p>
      </Card>
      <Card className="mt-4 flex flex-col gap-2 p-5">
        <h2 className="font-display text-lg font-semibold">
          {an.detail.readers} · {an.list.readCount(a.read, a.recipients)}
        </h2>
        {a.readers.length === 0 ? (
          <p className="text-text-muted">{an.detail.noReaders}</p>
        ) : (
          <ul>
            {a.readers.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap justify-between gap-2 border-b border-border py-2 last:border-b-0"
              >
                <span>
                  {r.name}
                  {r.role ? <span className="text-text-muted"> · {r.role}</span> : null}
                </span>
                <span className="text-sm text-text-muted">
                  {r.readAt ? an.detail.readAt(when(r.readAt)) : an.detail.notRead}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
