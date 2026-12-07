// Lab sessions (J3) for staff: plan, change, copy and cancel sessions for the batches you teach
// (the principal: every batch). Students see theirs on the home screen. Loaded when opened.
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  SelectField,
  Sheet,
  Switch,
  Tabs,
  TextField,
} from '@praxis/ui';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Copy, Plus } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { apiJson, can, field, type Bootstrap, type Me } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { s, sessionTitle } from '../messages-sessions.ts';
import { t } from '../messages.ts';
import { dayLabel, type Range, type Session } from '../sessions-data.ts';
import { Shell } from '../shell.tsx';
import { academicQuery, type Structure } from './people.tsx';

interface DishSummary {
  id: string;
  code: string;
  name: string;
}

type Open =
  { mode: 'new' } | { mode: 'edit'; session: Session } | { mode: 'copy'; session: Session };

const MAX_DISHES = 6;
const WINDOW_HOURS = [1, 2, 3, 4, 6, 8, 12, 24];

const dishesQuery = {
  queryKey: ['catalogue', 'dishes', '', false],
  queryFn: () => apiJson<DishSummary[]>('/api/catalogue/dishes'),
};

export default function SessionsScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const [tab, setTab] = useState<string>('upcoming');
  const [open, setOpen] = useState<Open>();
  if (!can(me, 'sessions.manage')) {
    return (
      <Shell data={data} me={me} active="sessions">
        <PageHeader title={s.title} />
        <NoPermissionState title={s.noPermission} />
      </Shell>
    );
  }
  const plan = (
    <Button onClick={() => setOpen({ mode: 'new' })}>
      <Plus aria-hidden className="size-4" />
      {s.plan}
    </Button>
  );
  const list = (range: Range, title: string, lead: string) => (
    <SessionList
      range={range}
      empty={
        <EmptyState title={title} action={range === 'upcoming' ? plan : undefined}>
          {lead}
        </EmptyState>
      }
      onOpen={(session) => setOpen({ mode: 'edit', session })}
    />
  );
  return (
    <Shell data={data} me={me} active="sessions">
      <PageHeader title={s.title}>{s.lead}</PageHeader>
      <div className="mb-5">{plan}</div>
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          {
            value: 'upcoming',
            label: s.upcoming,
            content: list('upcoming', s.emptyTitle, s.empty),
          },
          { value: 'past', label: s.past, content: list('past', s.pastEmptyTitle, s.pastEmpty) },
        ]}
      />
      {open ? (
        <SessionSheet
          key={open.mode === 'new' ? 'new' : `${open.mode}-${open.session.id}`}
          open={open}
          onClose={() => setOpen(undefined)}
          onCopy={(session) => setOpen({ mode: 'copy', session })}
        />
      ) : null}
    </Shell>
  );
}

function SessionList({
  range,
  empty,
  onOpen,
}: {
  range: Range;
  empty: ReactNode;
  onOpen: (session: Session) => void;
}) {
  // A page at a time: a college's year of sessions can run to a thousand.
  const query = useInfiniteQuery({
    queryKey: ['sessions', range, 'pages'],
    queryFn: ({ pageParam }) =>
      apiJson<{ today: string; sessions: Session[]; nextCursor: string | null }>(
        `/api/sessions?range=${range}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const today = query.data?.pages[0]?.today;
  return (
    <ListStates
      labels={s}
      query={{
        isPending: query.isPending,
        error: query.error,
        data: query.data?.pages.flatMap((p) => p.sessions),
        refetch: query.refetch,
      }}
      empty={empty}
    >
      {(rows) => (
        <>
          <Card className="px-4">
            <ul>
              {rows.map((x) => (
                <li key={x.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onOpen(x)}
                    className="flex min-h-14 w-full items-center gap-4 py-2.5 text-left"
                  >
                    <span className="w-24 shrink-0">
                      <span className="block text-sm font-semibold">
                        {x.scheduledOn === today ? s.today : dayLabel(x.scheduledOn)}
                      </span>
                      <span className="block text-sm text-text-muted">{x.startTime}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{sessionTitle(x)}</span>
                      <span className="block truncate text-sm text-text-muted">
                        {[x.batchName, x.dishes.map((d) => d.name).join(', ')]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {x.kind === 'outside_activity' ? (
                      <Badge tone="neutral">{s.kinds.outside_activity}</Badge>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {query.hasNextPage ? (
            <Button
              variant="secondary"
              wide
              className="mt-3"
              loading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {s.more}
            </Button>
          ) : null}
        </>
      )}
    </ListStates>
  );
}

function SessionSheet({
  open,
  onClose,
  onCopy,
}: {
  open: Open;
  onClose: () => void;
  onCopy: (session: Session) => void;
}) {
  const academic = useQuery(academicQuery);
  const dishes = useQuery(dishesQuery);
  const title =
    open.mode === 'new'
      ? s.form.new
      : open.mode === 'copy'
        ? s.form.copy
        : sessionTitle(open.session);
  const description =
    open.mode === 'copy'
      ? s.form.copyLead(dayLabel(open.session.scheduledOn))
      : open.mode === 'edit'
        ? `${open.session.batchName} · ${dayLabel(open.session.scheduledOn)}`
        : undefined;
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={title}
      description={description}
    >
      {academic.data && dishes.data ? (
        <SessionForm
          open={open}
          structure={academic.data}
          dishes={dishes.data}
          onClose={onClose}
          onCopy={onCopy}
        />
      ) : academic.error || dishes.error ? (
        <ErrorState
          title={navigator.onLine ? s.unreachable : t.app.offlineAction}
          onRetry={() => void Promise.all([academic.refetch(), dishes.refetch()])}
          retryLabel={t.app.retry}
        />
      ) : (
        <LoadingList rows={4} label={s.loading} />
      )}
    </Sheet>
  );
}

function SessionForm({
  open,
  structure,
  dishes,
  onClose,
  onCopy,
}: {
  open: Open;
  structure: Structure;
  dishes: DishSummary[];
  onClose: () => void;
  onCopy: (session: Session) => void;
}) {
  const source = open.mode === 'new' ? undefined : open.session;
  const editing = open.mode === 'edit' ? open.session : undefined;
  const queryClient = useQueryClient();
  const action = useAction();
  const navigate = useNavigate();
  const [notice, setNotice] = useState<string>();
  const batches = structure.programmes.flatMap((pr) =>
    pr.batches.map((b) => ({ id: b.id, label: `${pr.code} · ${b.name}`, subjects: pr.subjects })),
  );
  const [kind, setKind] = useState<Session['kind']>(source?.kind ?? 'kitchen_lab');
  const [batchId, setBatchId] = useState(source?.batchId ?? batches[0]?.id ?? '');
  const [subjectId, setSubjectId] = useState(source?.subjectId ?? '');
  const [alternate, setAlternate] = useState(source?.allowAlternateDish ?? false);
  const [menu, setMenu] = useState(() =>
    (source?.dishes ?? []).map((d, key) => ({ key, dishId: d.id })),
  );
  const [nextKey, setNextKey] = useState(menu.length);
  // The session's own subject stays choosable even if it has been archived since.
  const kept =
    editing?.subjectId && editing.subjectName
      ? [
          {
            id: editing.subjectId,
            code: '',
            name: `${editing.subjectName} (${s.form.archived})`,
            semesterNo: 0,
          },
        ]
      : [];
  const active = batches.find((b) => b.id === batchId)?.subjects ?? [];
  const subjects = [...active, ...kept.filter((k) => !active.some((x) => x.id === k.id))];
  // A subject from another programme (after changing the batch) is not offered or sent.
  const subject = subjects.some((x) => x.id === subjectId) ? subjectId : '';
  const lab = kind === 'kitchen_lab';
  const manage = editing ? editing.canManage : true;
  // Archived dishes already on the copied or edited menu stay visible; the server decides.
  const dishOptions = [
    ...(source?.dishes ?? [])
      .filter((d) => !dishes.some((x) => x.id === d.id))
      .map((d) => ({ value: d.id, label: `${d.name} (${s.form.archived})` })),
    ...dishes.map((d) => ({ value: d.id, label: `${d.name} · ${d.code}` })),
  ];
  const windows = [
    ...new Set([...WINDOW_HOURS.map((h) => h * 60), source?.uploadWindowMinutes ?? 180]),
  ]
    .toSorted((x, y) => x - y)
    .map((m) => ({ value: String(m), label: s.form.hours(m / 60) }));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sessions'] });
  const issues = action.issues;

  if (!editing && batches.length === 0)
    return <EmptyState title={s.title}>{s.noBatches}</EmptyState>;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const changes = {
      subjectId: subject || null,
      scheduledOn: field(form, 'scheduledOn'),
      startTime: field(form, 'startTime'),
      uploadWindowMinutes: Number(field(form, 'uploadWindowMinutes')),
      allowAlternateDish: lab && alternate,
      dishIds: lab ? menu.map((m) => m.dishId) : [],
    };
    void action.run(async () => {
      if (editing) {
        await apiJson(`/api/sessions/${editing.id}`, 'PATCH', changes);
      } else {
        await apiJson('/api/sessions', 'POST', {
          ...changes,
          kind,
          batchId,
          ...(open.mode === 'copy' ? { copiedFromSessionId: open.session.id } : {}),
        });
      }
      await refresh();
      if (editing) setNotice(s.form.saved);
      else onClose();
    });
  }
  const cancel = () =>
    void action.run(async () => {
      await apiJson(`/api/sessions/${editing?.id}/cancel`, 'POST');
      await refresh();
      onClose();
    });
  const addDish = () => {
    const unused = dishes.find((d) => !menu.some((m) => m.dishId === d.id)) ?? dishes[0];
    if (!unused) return;
    setMenu((all) => [...all, { key: nextKey, dishId: unused.id }]);
    setNextKey((k) => k + 1);
  };

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={!manage} className="flex flex-col gap-4">
        <Notice>{notice}</Notice>
        {editing ? null : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField
              label={s.form.kind}
              value={kind}
              onChange={(e) =>
                setKind(e.target.value === 'outside_activity' ? 'outside_activity' : 'kitchen_lab')
              }
              options={[
                { value: 'kitchen_lab', label: s.kinds.kitchen_lab },
                { value: 'outside_activity', label: s.kinds.outside_activity },
              ]}
            />
            <SelectField
              label={s.form.batch}
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              options={batches.map((b) => ({ value: b.id, label: b.label }))}
              error={issues.batchId}
            />
          </div>
        )}
        <SelectField
          label={s.form.subject}
          value={subject}
          onChange={(e) => setSubjectId(e.target.value)}
          options={[
            { value: '', label: s.form.noSubject },
            ...subjects.map((x) => ({
              value: x.id,
              label: x.code ? `${x.code} · ${x.name}` : x.name,
            })),
          ]}
          error={issues.subjectId}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={s.form.date}
            name="scheduledOn"
            type="date"
            defaultValue={editing?.scheduledOn ?? ''}
            required
            error={issues.scheduledOn}
          />
          <TextField
            label={s.form.start}
            name="startTime"
            type="time"
            defaultValue={source?.startTime ?? '09:30'}
            required
            error={issues.startTime}
          />
        </div>
        <SelectField
          label={s.form.window}
          name="uploadWindowMinutes"
          defaultValue={String(source?.uploadWindowMinutes ?? 180)}
          options={windows}
          description={s.form.windowHint}
          error={issues.uploadWindowMinutes}
        />
        {editing && manage ? <UploadWindow session={editing} /> : null}
        {editing && manage ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => void navigate({ to: `/sessions/${editing.id}/attendance` })}
          >
            {s.attendance}
          </Button>
        ) : null}
        {lab ? (
          <>
            <Switch label={s.form.alternate} checked={alternate} onCheckedChange={setAlternate} />
            <h3 className="font-display text-lg font-semibold">{s.form.menu}</h3>
            <p className="-mt-3 text-sm text-text-muted">{s.form.menuHint}</p>
            {dishOptions.length === 0 ? <p className="text-text-muted">{s.form.noDishes}</p> : null}
            <ol className="flex flex-col gap-3">
              {menu.map((m, i) => (
                <li key={m.key} className="flex items-end gap-2">
                  <SelectField
                    className="min-w-0 flex-1"
                    label={s.form.dish(i + 1)}
                    value={m.dishId}
                    onChange={(e) =>
                      setMenu((all) =>
                        all.map((x) => (x.key === m.key ? { ...x, dishId: e.target.value } : x)),
                      )
                    }
                    options={dishOptions}
                  />
                  {manage ? (
                    <Button
                      variant="ghost"
                      onClick={() => setMenu((all) => all.filter((x) => x.key !== m.key))}
                    >
                      {s.form.removeDish}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ol>
            {issues.dishIds ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {issues.dishIds}
              </p>
            ) : null}
            {manage ? (
              <Button
                variant="secondary"
                onClick={addDish}
                disabled={menu.length >= MAX_DISHES || dishes.length === 0}
              >
                <Plus aria-hidden className="size-4" />
                {s.form.addDish}
              </Button>
            ) : null}
          </>
        ) : (
          <p className="text-text-muted">{s.form.outside}</p>
        )}
        {manage ? (
          <>
            <Problem>{action.error}</Problem>
            <Button type="submit" size="lg" wide loading={action.busy}>
              {editing ? s.form.save : s.form.create}
            </Button>
          </>
        ) : null}
        {editing ? (
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            <Button variant="secondary" disabled={action.busy} onClick={() => onCopy(editing)}>
              <Copy aria-hidden className="size-4" />
              {s.form.copyAction}
            </Button>
            {manage ? (
              <>
                <p className="text-sm text-text-muted">{s.form.cancelNote}</p>
                <Button variant="ghost" disabled={action.busy} onClick={cancel}>
                  {s.form.cancel}
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </fieldset>
    </form>
  );
}

/** When photos are accepted until, and opening uploads again for a while (J5.4). */
function UploadWindow({ session }: { session: Session }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [minutes, setMinutes] = useState('60');
  const [closesAt, setClosesAt] = useState(session.uploadClosesAt);
  const open = Date.parse(closesAt) > Date.now();
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium">
        {open ? s.window.openUntil(timeOf(closesAt)) : s.window.closedAt(timeOf(closesAt))}
      </p>
      <div className="flex items-end gap-2">
        <SelectField
          className="min-w-0 flex-1"
          label={s.window.forHowLong}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          options={[30, 60, 120, 240].map((m) => ({
            value: String(m),
            label: s.form.hours(m / 60),
          }))}
        />
        <Button
          variant="secondary"
          loading={action.busy}
          onClick={() =>
            void action.run(async () => {
              const done = await apiJson<{ uploadClosesAt: string }>(
                `/api/sessions/${session.id}/upload-window`,
                'POST',
                { minutes: Number(minutes) },
              );
              setClosesAt(done.uploadClosesAt);
              await queryClient.invalidateQueries({ queryKey: ['sessions'] });
            })
          }
        >
          {s.window.open}
        </Button>
      </div>
      <Problem>{action.error}</Problem>
    </div>
  );
}

const timeOf = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
