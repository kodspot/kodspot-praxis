// Rights requests (PRIVACY.md section 6). Everyone raises and follows their own on the privacy
// screen (YourRights); the principal answers them all on /rights, and raises one for someone.
import {
  Button,
  Card,
  EmptyState,
  NoPermissionState,
  PageHeader,
  SelectField,
  Sheet,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { ApiError, apiJson, can, SIGNED_OUT, type Bootstrap, type Me } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { rr } from '../messages-rights.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { peopleQuery } from './people.tsx';

type Kind = keyof typeof rr.types;
type State = keyof typeof rr.states;
interface RightsItem {
  id: string;
  type: Kind;
  details: string;
  status: State;
  person: { id: string; name: string };
  onBehalf: boolean;
  dueAt: string;
  createdAt: string;
  resolution: string | null;
  resolvedAt: string | null;
  bundle: { status: 'pending' | 'ready' | 'failed' | 'expired'; expiresAt: string | null } | null;
}

const KINDS = Object.keys(rr.types).filter((k): k is Kind => k in rr.types);
/** The college's requests (the principal), or with `mine` one's own: the principal's too. */
const rightsQuery = (mine = false) => ({
  queryKey: ['rights', mine ? 'mine' : 'all'],
  queryFn: () =>
    apiJson<{ items: RightsItem[]; capped: boolean }>(`/api/rights${mine ? '?mine=true' : ''}`),
  // While a data bundle is being made, look again every few seconds.
  refetchInterval: (query: { state: { data?: { items: RightsItem[] } } }) =>
    query.state.data?.items.some((r) => r.bundle?.status === 'pending') ? 4000 : false,
});
const bundleUrl = (id: string) => `/api/rights/${id}/bundle`;

/**
 * Downloads a file the API serves and saves it. A refusal comes back as an ApiError, so the
 * re-check sheet can ask for a passkey or code and try again (a plain link cannot).
 */
async function saveFile(url: string, name: string): Promise<void> {
  const response = await fetch(url);
  // Signed out meanwhile: the app shows the sign-in screen, as for any other call (api.ts).
  if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    const field = (key: string) => {
      const value: unknown = Reflect.get(Object(body), key);
      return typeof value === 'string' ? value : undefined;
    };
    throw new ApiError(
      response.status,
      field('error') ?? 'error',
      field('message') ?? rr.bundle.notSaved,
    );
  }
  const href = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.click();
  // Not at once: Safari and every iOS browser may start the download after the click returns
  // (as on the share screen).
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
const linkClass = 'font-semibold text-accent-ink underline underline-offset-4';
const day = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'long' }).format(new Date(iso));
const daysUntil = (iso: string) => Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000);
const isOpen = (r: RightsItem) => r.status === 'open' || r.status === 'in_progress';

/** The form: what they want, and the details. `personId` when the principal raises it for someone. */
function RaiseForm({ personId, onDone }: { personId?: string; onDone?: () => void }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [type, setType] = useState<Kind>('access');
  const [details, setDetails] = useState('');
  const [sent, setSent] = useState<string>();
  return (
    <div className="flex flex-col gap-3">
      <Notice>{sent}</Notice>
      <Problem>{action.error}</Problem>
      <SelectField
        label={rr.own.type}
        description={rr.hints[type]}
        value={type}
        onChange={(e) => {
          const next = KINDS.find((k) => k === e.target.value);
          if (next) setType(next);
        }}
        options={KINDS.map((k) => ({ value: k, label: rr.types[k] }))}
      />
      <TextAreaField
        mono={false}
        label={rr.own.details}
        description={rr.own.detailsHint}
        value={details}
        maxLength={2000}
        rows={4}
        error={action.issues.details}
        onChange={(e) => setDetails(e.target.value)}
      />
      <Button
        loading={action.busy}
        disabled={details.trim().length < 10 || personId === ''}
        onClick={() =>
          void action.run(async () => {
            const made = await apiJson<{ dueAt: string }>('/api/rights', 'POST', {
              type,
              details,
              ...(personId ? { personId } : {}),
            });
            setDetails('');
            setSent(rr.own.sent(day(made.dueAt)));
            await queryClient.invalidateQueries({ queryKey: ['rights'] });
            onDone?.();
          })
        }
      >
        {rr.own.send}
      </Button>
    </div>
  );
}

/** On the privacy screen: raise one, and follow your own. */
export function YourRights({ me }: { me: Me }) {
  const list = useQuery({ ...rightsQuery(true), enabled: can(me, 'rights.raise') });
  if (!can(me, 'rights.raise')) return null;
  return (
    <Card className="flex flex-col gap-4 p-6 md:col-span-2">
      <div>
        <h2 className="font-display text-xl font-semibold">{rr.own.title}</h2>
        <p className="mt-1 text-sm text-text-muted">{rr.own.lead}</p>
      </div>
      <RaiseForm />
      <h3 className="font-display text-lg font-semibold">{rr.own.yours}</h3>
      <ListStates
        labels={rr.own}
        query={{
          isPending: list.isPending,
          error: list.error,
          data: list.data?.items,
          refetch: list.refetch,
        }}
        empty={<p className="text-sm text-text-muted">{rr.own.none}</p>}
      >
        {(rows) => (
          <ul className="flex flex-col gap-3">
            {rows.map((r) => (
              <li key={r.id} className="rounded-md border border-border p-3">
                <p className="font-medium">
                  {rr.types[r.type]} · {rr.states[r.status]}
                </p>
                <p className="text-sm text-text-muted">
                  {r.resolvedAt ? rr.own.answered(day(r.resolvedAt)) : rr.own.dueBy(day(r.dueAt))}
                </p>
                {r.resolution ? <p className="mt-2 text-sm">{r.resolution}</p> : null}
                {r.bundle?.status === 'ready' && r.bundle.expiresAt ? (
                  <a
                    href={bundleUrl(r.id)}
                    download
                    className={`mt-2 inline-block text-sm ${linkClass}`}
                  >
                    {rr.bundle.own(day(r.bundle.expiresAt))}
                  </a>
                ) : r.bundle?.status === 'pending' ? (
                  <p className="mt-2 text-sm text-text-muted">{rr.bundle.ownMaking}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </ListStates>
      {list.data?.capped ? <p className="text-sm text-text-muted">{rr.own.capped}</p> : null}
    </Card>
  );
}

/** /rights: every request, for the principal to answer. */
export default function RightsScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const list = useQuery({ ...rightsQuery(), enabled: can(me, 'rights.manage') });
  const [openId, setOpenId] = useState<string>();
  const [raising, setRaising] = useState(false);
  const open = list.data?.items.find((r) => r.id === openId);
  return (
    <Shell data={data} me={me} active="rights">
      <PageHeader
        title={rr.list.title}
        action={
          can(me, 'rights.manage') ? (
            <Button onClick={() => setRaising(true)}>{rr.list.raise}</Button>
          ) : null
        }
      >
        {rr.list.lead}
      </PageHeader>
      {can(me, 'rights.manage') ? (
        <ListStates
          labels={rr.list}
          query={{
            isPending: list.isPending,
            error: list.error,
            data: list.data?.items,
            refetch: list.refetch,
          }}
          empty={<EmptyState title={rr.list.emptyTitle}>{rr.list.empty}</EmptyState>}
        >
          {(rows) => (
            <Card className="px-4">
              <ul>
                {rows.map((r) => {
                  const left = daysUntil(r.dueAt);
                  return (
                    <li key={r.id} className="border-b border-border last:border-b-0">
                      <button
                        type="button"
                        className="flex w-full flex-col gap-1 py-3 text-left"
                        onClick={() => setOpenId(r.id)}
                      >
                        <span className="font-medium">
                          {r.person.name} · {rr.types[r.type]}
                          {r.onBehalf ? ` (${rr.list.onBehalf})` : ''}
                        </span>
                        <span className="text-sm text-text-muted">
                          {rr.states[r.status]}
                          {isOpen(r)
                            ? ` · ${left < 0 ? rr.list.overdue(-left) : rr.list.dueIn(left)}`
                            : r.resolvedAt
                              ? ` · ${day(r.resolvedAt)}`
                              : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </ListStates>
      ) : (
        <NoPermissionState title={rr.list.noPermission} />
      )}
      {list.data?.capped ? <p className="mt-3 text-sm text-text-muted">{rr.list.capped}</p> : null}
      {open ? <Answer item={open} onClose={() => setOpenId(undefined)} /> : null}
      {raising ? <RaiseFor onClose={() => setRaising(false)} /> : null}
    </Shell>
  );
}

function Answer({ item, onClose }: { item: RightsItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  // Making a data bundle is a data export: a passkey or code check from the last 10 minutes.
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [resolution, setResolution] = useState('');
  const [notice, setNotice] = useState<string>();
  const move = (status: 'in_progress' | 'resolved' | 'rejected') =>
    void action.run(async () => {
      await apiJson(`/api/rights/${item.id}/status`, 'POST', {
        status,
        ...(status === 'in_progress' ? {} : { resolution }),
      });
      setNotice(status === 'in_progress' ? rr.answer.started : rr.answer.closed);
      await queryClient.invalidateQueries({ queryKey: ['rights'] });
    });
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={`${item.person.name} · ${rr.types[item.type]}`}
      description={`${rr.states[item.status]} · ${rr.own.dueBy(day(item.dueAt))}`}
    >
      <div className="flex flex-col gap-4">
        <Notice>{notice}</Notice>
        <Problem>{action.error}</Problem>
        <p className="whitespace-pre-wrap rounded-md bg-surface-sunken p-3">{item.details}</p>
        {item.type === 'access' ? (
          <div role="status" className="flex flex-col gap-2 text-sm">
            {item.bundle?.status === 'pending' ? <p>{rr.bundle.making}</p> : null}
            {item.bundle?.status === 'ready' && item.bundle.expiresAt ? (
              <p>
                {rr.bundle.ready(day(item.bundle.expiresAt))}{' '}
                {/* Someone else's data: the server asks for a fresh check, this sheet answers it. */}
                <button
                  type="button"
                  className={linkClass}
                  onClick={() =>
                    void action.run(() => saveFile(bundleUrl(item.id), 'praxis-data.zip'))
                  }
                >
                  {rr.bundle.download}
                </button>
              </p>
            ) : null}
            {item.bundle?.status === 'failed' ? <p>{rr.bundle.failed}</p> : null}
            {item.bundle?.status === 'expired' ? <p>{rr.bundle.expired}</p> : null}
          </div>
        ) : null}
        {item.type === 'access' &&
        isOpen(item) &&
        item.bundle?.status !== 'pending' &&
        item.bundle?.status !== 'ready' ? (
          <Button
            variant="secondary"
            loading={action.busy}
            onClick={() =>
              void action.run(async () => {
                await apiJson(bundleUrl(item.id), 'POST');
                await queryClient.invalidateQueries({ queryKey: ['rights'] });
              })
            }
          >
            {rr.bundle.make}
          </Button>
        ) : null}
        {isOpen(item) ? (
          <>
            {item.status === 'open' ? (
              <Button variant="secondary" loading={action.busy} onClick={() => move('in_progress')}>
                {rr.answer.start}
              </Button>
            ) : null}
            <TextAreaField
              mono={false}
              label={rr.answer.resolution}
              description={rr.answer.resolutionHint}
              value={resolution}
              maxLength={2000}
              rows={4}
              error={action.issues.resolution}
              onChange={(e) => setResolution(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                loading={action.busy}
                disabled={resolution.trim().length < 3}
                onClick={() => move('resolved')}
              >
                {rr.answer.resolve}
              </Button>
              <Button
                variant="danger"
                loading={action.busy}
                disabled={resolution.trim().length < 3}
                onClick={() => move('rejected')}
              >
                {rr.answer.reject}
              </Button>
            </div>
          </>
        ) : item.resolution ? (
          <p className="text-sm">{item.resolution}</p>
        ) : null}
      </div>
      {recheck.sheet}
    </Sheet>
  );
}

function RaiseFor({ onClose }: { onClose: () => void }) {
  const [search, setSearch] = useState('');
  const [personId, setPersonId] = useState('');
  const q = useDeferredValue(search.trim().slice(0, 100));
  const people = useQuery({
    ...peopleQuery({ q }),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
  });
  const found = q ? (people.data?.items ?? []) : [];
  return (
    <Sheet open onOpenChange={(next) => (next ? undefined : onClose())} title={rr.raise.title}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">{rr.raise.lead}</p>
        <TextField
          label={rr.raise.search}
          type="search"
          maxLength={100}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPersonId('');
          }}
        />
        {q && people.error ? (
          <p role="alert" className="text-sm text-danger">
            {navigator.onLine ? rr.raise.unreachable : t.app.offlineAction}
          </p>
        ) : q && people.data && found.length === 0 ? (
          <p className="text-sm text-text-muted">{rr.raise.none}</p>
        ) : null}
        {q && people.data?.capped ? (
          <p role="status" className="text-sm text-text-muted">
            {rr.raise.capped}
          </p>
        ) : null}
        {found.length > 0 ? (
          <SelectField
            label={rr.raise.pick}
            value={personId}
            onChange={(e) => setPersonId(e.target.value)}
            options={[
              { value: '', label: '' },
              ...found.map((x) => ({ value: x.id, label: `${x.name} · ${x.email}` })),
            ]}
          />
        ) : null}
        <RaiseForm personId={personId} />
      </div>
    </Sheet>
  );
}
