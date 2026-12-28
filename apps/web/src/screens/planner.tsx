// The practical planner (Phase 15d; Kishan, 13 and 14 Dec 2026): when and where, the menu by course
// with each dish's pax, team size and note, dishes added from the recipes or created by name, a
// pasted menu read on this device, a past practical copied, and published now, later or kept a
// draft. On a laptop two columns; on a phone one.
import { uuidv7 } from '@praxis/shared';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  PickerField,
  SelectField,
  Sheet,
  Switch,
  Tabs,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Copy, Minus, Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Notice, Problem } from '../action.tsx';
import { ApiError, apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { readMenu } from '../menu-paste.ts';
import { p } from '../messages-planner.ts';
import { sessionTitle } from '../messages-sessions.ts';
import { t } from '../messages.ts';
import { dayLabel, sessionsQuery, type Session } from '../sessions-data.ts';
import { Shell } from '../shell.tsx';
import { DishSheet } from './catalogue.tsx';
import { academicQuery } from './people.tsx';
import { UploadWindow } from './sessions.tsx';

export interface DishRow {
  id: string;
  code: string;
  name: string;
  courseId: string | null;
  recipe: 'complete' | 'no_lines' | 'no_method';
  status: string;
  /** dish, or activity (ADR-0028). */
  kind?: string;
}
export interface Course {
  id: string;
  key: string | null;
  name: string;
  parentId: string | null;
  isOffered: boolean;
}
interface Lab {
  id: string;
  name: string;
}
interface Item {
  key: number;
  dishId: string;
  courseId: string | null;
  pax: number | null;
  /** null: no limit (a practical planned before team sizes). */
  teamSize: number | null;
  note: string;
}
type Publish = 'now' | 'at' | 'draft';

const WINDOW_HOURS = [1, 2, 3, 4, 6, 8, 12, 24];
const MAX_DISHES = 40;

/** Today on this device, as YYYY-MM-DD. The server keeps the college's day. */

/** A code for a dish made by name: its initials and a short random tail, as the catalogue takes. */
const codeFor = (name: string) =>
  `${
    name
      .split(/\s+/)
      .map((w) => w.replace(/[^A-Za-z0-9]/g, '').charAt(0))
      .join('')
      .toUpperCase()
      .slice(0, 8) || 'D'
  }-${crypto.getRandomValues(new Uint16Array(1))[0]?.toString(16).toUpperCase() ?? '0'}`;

export default function PlannerScreen({
  data,
  me,
  mode,
  id,
}: {
  data: Bootstrap;
  me: Me;
  mode: 'new' | 'edit' | 'copy';
  id?: string;
}) {
  const academic = useQuery(academicQuery);
  const dishes = useQuery({
    queryKey: ['catalogue', 'dishes', '', false],
    queryFn: () => apiJson<DishRow[]>('/api/catalogue/dishes'),
  });
  const courses = useQuery({
    queryKey: ['catalogue', 'courses'],
    queryFn: () => apiJson<Course[]>('/api/catalogue/courses'),
    staleTime: 600_000,
  });
  const labs = useQuery({ queryKey: ['labs'], queryFn: () => apiJson<Lab[]>('/api/labs') });
  const session = useQuery({
    queryKey: ['sessions', 'one', id],
    queryFn: () => apiJson<Session>(`/api/sessions/${id ?? ''}`),
    enabled: id !== undefined,
  });
  // The college's day by the server's clock, not this device's: a new practical starts on it.
  // Asked afresh each time: a copy kept from before midnight would start on yesterday.
  const today = useQuery({
    ...sessionsQuery('today'),
    enabled: mode === 'new',
    refetchOnMount: 'always',
  });
  const title = mode === 'new' ? p.newTitle : mode === 'copy' ? p.copyTitle : p.editTitle;
  if (!can(me, 'sessions.manage'))
    return (
      <Shell data={data} me={me} active="sessions">
        <PageHeader title={title} />
        <NoPermissionState title={p.noPermission} />
      </Shell>
    );
  const all = [
    academic,
    dishes,
    courses,
    labs,
    ...(id ? [session] : []),
    ...(mode === 'new' ? [today] : []),
  ];
  const failed = all.find((q) => q.error);
  const ready = all.every((q) => q.data) && !(mode === 'new' && today.isFetching);
  return (
    <Shell data={data} me={me} active="sessions">
      {ready && academic.data && dishes.data && courses.data && labs.data ? (
        <Planner
          me={me}
          mode={mode}
          session={session.data}
          structure={academic.data}
          dishes={dishes.data}
          courses={courses.data}
          labs={labs.data}
          today={today.data?.today ?? ''}
        />
      ) : failed ? (
        <>
          <PageHeader title={title} />
          <ErrorState
            title={navigator.onLine ? p.unreachable : p.offline}
            onRetry={() => void Promise.all(all.map((q) => q.refetch()))}
            retryLabel={t.app.retry}
          />
        </>
      ) : (
        <>
          <PageHeader title={title} />
          <LoadingList rows={6} label={p.loading} />
        </>
      )}
    </Shell>
  );
}

function Planner({
  me,
  mode,
  session,
  structure,
  dishes,
  courses,
  labs,
  today,
}: {
  me: Me;
  mode: 'new' | 'edit' | 'copy';
  /** The college's day, for a new practical. */
  today: string;
  session: Session | undefined;
  structure: Awaited<ReturnType<typeof academicQuery.queryFn>>;
  dishes: DishRow[];
  courses: Course[];
  labs: Lab[];
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const editing = mode === 'edit' ? session : undefined;
  // The copy this form was made from (audit A24): a background refetch does not move it, only
  // this form's own save or a refused one, whose message asks to check and save again.
  const [version, setVersion] = useState(editing?.updatedAt);
  const latestVersion = () =>
    queryClient.getQueryData<Session>(['sessions', 'one', editing?.id])?.updatedAt;
  const batches = structure.programmes.flatMap((pr) =>
    pr.batches.map((b) => ({
      id: b.id,
      label: `${pr.code} · ${b.name}`,
      students: b.students,
      subjects: pr.subjects,
    })),
  );
  const [kind, setKind] = useState<Session['kind']>(session?.kind ?? 'kitchen_lab');
  const [batchId, setBatchId] = useState(session?.batchId ?? batches[0]?.id ?? '');
  const [subjectId, setSubjectId] = useState(session?.subjectId ?? '');
  const [labId, setLabId] = useState(session?.labId ?? '');
  const [day, setDay] = useState(editing?.scheduledOn ?? (mode === 'new' ? today : ''));
  const [start, setStart] = useState(session?.startTime ?? '09:30');
  const [end, setEnd] = useState(session?.endTime ?? '');
  const [pax, setPax] = useState<number | null>(session?.pax ?? null);
  const [windowMinutes, setWindowMinutes] = useState(session?.uploadWindowMinutes ?? 180);
  const [alternate, setAlternate] = useState(session?.allowAlternateDish ?? false);
  const initialPublish: Publish =
    editing?.publishState === 'draft'
      ? 'draft'
      : editing?.publishState === 'scheduled'
        ? 'at'
        : 'now';
  const [publish, setPublish] = useState<Publish>(initialPublish);
  // The college's clock, never this device's (audit A60).
  const [publishAt, setPublishAt] = useState(
    editing?.publishState === 'scheduled' ? (editing.publishAtLocal ?? '') : '',
  );
  const [items, setItems] = useState<Item[]>(() =>
    (
      session?.items ??
      (session?.dishes ?? []).map((d) => ({
        dishId: d.id,
        courseId: null,
        pax: null,
        teamSize: null,
        note: null,
      }))
    ).map((i, key) => ({
      key,
      dishId: i.dishId,
      courseId: i.courseId,
      pax: i.pax,
      teamSize: i.teamSize,
      note: i.note ?? '',
    })),
  );
  const [nextKey, setNextKey] = useState(items.length);
  const [panel, setPanel] = useState<{ courseId: string | null } | null>(null);
  const [recipeOf, setRecipeOf] = useState<string | null>(null);
  const [clash, setClash] = useState<string | null>(null);
  const [problem, setProblem] = useState<string>();
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // Made when the planner opens: Save pressed again after a lost answer plans it once (A77).
  const [clientId] = useState(() => uuidv7());

  const dishById = useMemo(() => new Map(dishes.map((d) => [d.id, d])), [dishes]);
  const name = (dishId: string) =>
    dishById.get(dishId)?.name ?? session?.dishes.find((d) => d.id === dishId)?.name ?? '';
  const courseOf = (i: Item) => i.courseId ?? dishById.get(i.dishId)?.courseId ?? null;
  const courseName = (courseId: string | null) => {
    const c = courses.find((x) => x.id === courseId);
    if (!c) return p.menu.noCourse;
    const parent = courses.find((x) => x.id === c.parentId);
    return parent ? `${parent.name} · ${c.name}` : c.name;
  };
  const batch = batches.find((b) => b.id === batchId);
  const subjects = batch?.subjects ?? [];
  const lab = kind === 'kitchen_lab';
  // A dish with no team limit takes anyone.
  const places = items.reduce((n, i) => n + (i.teamSize ?? Number.POSITIVE_INFINITY), 0);
  const unready = items.filter((i) => dishById.get(i.dishId)?.recipe !== 'complete');
  // The menu in the college's serving order; dishes with no course last.
  const groups = [
    ...courses.map((c) => ({ courseId: c.id, items: items.filter((i) => courseOf(i) === c.id) })),
    { courseId: null, items: items.filter((i) => courseOf(i) === null) },
  ].filter((g) => g.items.length > 0);
  const empty = courses.filter(
    (c) => !groups.some((g) => g.courseId === c.id) && !courses.some((x) => x.parentId === c.id),
  );

  const change = (key: number, patch: Partial<Item>) =>
    setItems((all) => all.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  function addDishes(list: { dishId: string; courseId: string | null }[]) {
    const fresh = list.filter((x) => !items.some((i) => i.dishId === x.dishId));
    setItems((all) => [
      ...all,
      ...fresh.map((x, n) => ({
        key: nextKey + n,
        dishId: x.dishId,
        courseId: x.courseId,
        pax: null,
        teamSize: 3,
        note: '',
      })),
    ]);
    setNextKey((k) => k + fresh.length);
    return fresh.length;
  }

  async function save(bookAnyway = false) {
    setBusy(true);
    setProblem(undefined);
    setIssues({});
    const body = {
      subjectId: subjectId || null,
      scheduledOn: day,
      startTime: start,
      endTime: end || null,
      uploadWindowMinutes: windowMinutes,
      allowAlternateDish: lab && alternate,
      items: items.map((i) => ({
        dishId: i.dishId,
        courseId: courseOf(i),
        pax: i.pax,
        teamSize: i.teamSize,
        note: i.note.trim() || null,
      })),
      labId: labId || null,
      pax,
      publish,
      // As typed: the server reads it on the college's clock (audit A60).
      ...(publish === 'at' && publishAt ? { publishAt } : {}),
      bookAnyway,
    };
    try {
      // The copy this form was made from: a save someone made since is not undone unseen (A24).
      if (editing)
        await apiJson(`/api/sessions/${editing.id}`, 'PATCH', {
          ...body,
          ...(version ? { updatedAt: version } : {}),
        });
      else
        await apiJson('/api/sessions', 'POST', {
          ...body,
          clientId,
          kind,
          batchId,
          ...(mode === 'copy' && session ? { copiedFromSessionId: session.id } : {}),
        });
      setClash(null);
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      // shortcut: the version is read back after the save, so a save by someone else in that
      // moment is taken in; the PATCH answering with its version would close it.
      if (editing) setVersion(latestVersion());
      if (editing) setNotice(p.publish.saved);
      else void navigate({ to: '/sessions' });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'clash') setClash(error.message);
      else if (error instanceof ApiError && error.code === 'stale') {
        // What was typed stays; the next save is made over the copy read now.
        setProblem(error.message);
        await queryClient.invalidateQueries({ queryKey: ['sessions', 'one', editing?.id] });
        setVersion(latestVersion());
      } else if (error instanceof ApiError) {
        setProblem(error.message);
        setIssues(error.issues);
      } else setProblem(navigator.onLine ? t.app.unreachable : t.app.offlineAction);
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (!editing) return;
    setBusy(true);
    try {
      await apiJson(`/api/sessions/${editing.id}/cancel`, 'POST');
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      void navigate({ to: '/sessions' });
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : t.app.unreachable);
    } finally {
      setBusy(false);
    }
  }

  if (!editing && batches.length === 0)
    return (
      <>
        <PageHeader title={p.newTitle} />
        <EmptyState title={p.newTitle}>{p.noBatches}</EmptyState>
      </>
    );
  const state = editing ? p.states[editing.publishState] : p.states.unsaved;
  const heading =
    mode === 'edit' && editing
      ? `${sessionTitle(editing)} · ${dayLabel(editing.scheduledOn)}`
      : null;

  return (
    <>
      <div className="mb-2">
        <Button variant="ghost" onClick={() => void navigate({ to: '/sessions' })}>
          {p.back}
        </Button>
      </div>
      <PageHeader title={mode === 'new' ? p.newTitle : mode === 'copy' ? p.copyTitle : p.editTitle}>
        <span className="flex flex-wrap items-center gap-2">
          {heading ? <span>{heading}</span> : null}
          <Badge tone={editing?.publishState === 'published' ? 'success' : 'neutral'}>
            {state}
          </Badge>
          {mode === 'copy' ? <span className="text-sm">{p.copyLead}</span> : null}
        </span>
      </PageHeader>
      <Notice>{notice}</Notice>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card className="flex flex-col gap-4 p-5">
            <h2 className="font-display text-lg font-semibold">{p.when.title}</h2>
            {editing ? null : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SelectField
                  label={p.when.kind}
                  value={kind}
                  onChange={(e) =>
                    setKind(
                      e.target.value === 'outside_activity' ? 'outside_activity' : 'kitchen_lab',
                    )
                  }
                  options={[
                    { value: 'kitchen_lab', label: 'Kitchen lab' },
                    { value: 'outside_activity', label: 'Outside activity' },
                  ]}
                />
                <SelectField
                  label={p.when.batch}
                  value={batchId}
                  onChange={(e) => setBatchId(e.target.value)}
                  options={batches.map((b) => ({ value: b.id, label: b.label }))}
                  error={issues.batchId}
                />
              </div>
            )}
            <SelectField
              label={p.when.subject}
              value={subjects.some((x) => x.id === subjectId) ? subjectId : ''}
              onChange={(e) => setSubjectId(e.target.value)}
              options={[
                { value: '', label: p.when.noSubject },
                ...subjects.map((x) => ({ value: x.id, label: `${x.code} · ${x.name}` })),
              ]}
              error={issues.subjectId}
            />
            <div role="radiogroup" aria-label={p.when.lab} className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold">{p.when.lab}</span>
              <div className="flex flex-wrap gap-2">
                {[{ id: '', name: p.when.noLab }, ...labs].map((l) => (
                  <button
                    key={l.id || 'none'}
                    type="button"
                    role="radio"
                    aria-checked={labId === l.id}
                    onClick={() => {
                      setLabId(l.id);
                      setClash(null);
                    }}
                    className={`min-h-11 rounded-pill border px-4 text-sm font-semibold transition-colors ${
                      labId === l.id
                        ? 'border-accent bg-accent-soft text-accent-ink'
                        : 'border-border bg-surface-raised text-text'
                    }`}
                  >
                    {l.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <PickerField
                className="col-span-2 sm:col-span-1"
                label={p.when.day}
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
                required
                error={issues.scheduledOn}
              />
              <PickerField
                label={p.when.start}
                type="time"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                required
                error={issues.startTime}
              />
              <PickerField
                label={p.when.end}
                type="time"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                error={issues.endTime}
              />
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex items-end gap-1">
                <Button
                  variant="secondary"
                  aria-label={p.when.fewer}
                  onClick={() => setPax((n) => Math.max(1, (n ?? 40) - 5))}
                >
                  <Minus aria-hidden className="size-4" />
                </Button>
                <TextField
                  className="w-44"
                  label={p.when.pax}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={500}
                  value={pax ?? ''}
                  onChange={(e) => setPax(e.target.value === '' ? null : Number(e.target.value))}
                  error={issues.pax}
                />
                <Button
                  variant="secondary"
                  aria-label={p.when.more}
                  onClick={() => setPax((n) => Math.min(500, (n ?? 35) + 5))}
                >
                  <Plus aria-hidden className="size-4" />
                </Button>
              </div>
              <p className="text-sm text-text-muted">{p.when.paxHint}</p>
            </div>
            <SelectField
              label={p.when.window}
              value={String(windowMinutes)}
              onChange={(e) => setWindowMinutes(Number(e.target.value))}
              options={[...new Set([...WINDOW_HOURS.map((h) => h * 60), windowMinutes])]
                .toSorted((x, y) => x - y)
                .map((m) => ({
                  value: String(m),
                  label: m / 60 === 1 ? '1 hour' : `${m / 60} hours`,
                }))}
            />
            {lab ? (
              <Switch label={p.when.alternate} checked={alternate} onCheckedChange={setAlternate} />
            ) : null}
          </Card>

          <Card className="flex flex-col gap-3 p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-semibold">{p.menu.title}</h2>
              {items.length > 0 ? (
                <span className="text-sm text-text-muted">
                  {p.menu.count(items.length, groups.length)}
                </span>
              ) : null}
            </div>
            {!lab ? <p className="text-text-muted">{p.menu.outside}</p> : null}
            {
              <>
                {items.length === 0 ? <p className="text-text-muted">{p.menu.empty}</p> : null}
                {groups.map((g) => (
                  <section
                    key={g.courseId ?? 'none'}
                    aria-label={courseName(g.courseId)}
                    className="flex flex-col border-t border-border pt-3"
                  >
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-accent-ink">
                      {courseName(g.courseId)}
                    </h3>
                    <ul className="flex flex-col divide-y divide-border">
                      {g.items.map((i) => (
                        <MenuRow
                          key={i.key}
                          item={i}
                          name={name(i.dishId)}
                          recipe={dishById.get(i.dishId)?.recipe ?? 'complete'}
                          practicalPax={pax}
                          onChange={(patch) => change(i.key, patch)}
                          onRemove={() => setItems((all) => all.filter((x) => x.key !== i.key))}
                          onRecipe={() => setRecipeOf(i.dishId)}
                        />
                      ))}
                    </ul>
                    <Button
                      variant="ghost"
                      className="self-start"
                      disabled={items.length >= MAX_DISHES}
                      onClick={() => setPanel({ courseId: g.courseId })}
                    >
                      <Plus aria-hidden className="size-4" />
                      {p.menu.add(courseName(g.courseId))}
                    </Button>
                  </section>
                ))}
                {issues.dishIds || issues.items ? (
                  <p role="alert" className="text-sm font-medium text-danger">
                    {issues.dishIds ?? issues.items}
                  </p>
                ) : null}
                <div className="flex flex-col gap-2 border-t border-border pt-3">
                  <span className="text-sm font-semibold">{p.menu.addCourse}</span>
                  <div className="flex flex-wrap gap-2">
                    {empty.map((c) => (
                      <Button
                        key={c.id}
                        variant="secondary"
                        disabled={!c.isOffered || items.length >= MAX_DISHES}
                        title={c.isOffered ? undefined : p.menu.notOffered}
                        onClick={() => setPanel({ courseId: c.id })}
                      >
                        {c.isOffered ? <Plus aria-hidden className="size-4" /> : null}
                        {courseName(c.id)}
                        {c.isOffered ? '' : ` · ${p.menu.notOffered}`}
                      </Button>
                    ))}
                  </div>
                </div>
              </>
            }
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          {lab || items.length > 0 || kind === 'outside_activity' ? (
            <StartFrom
              courses={courses}
              dishes={dishes}
              onMenu={items.map((i) => i.dishId)}
              onAdd={addDishes}
              onPax={setPax}
              onDay={setDay}
            />
          ) : null}
          <Card className="flex flex-col gap-3 p-5">
            <h2 className="font-display text-lg font-semibold">{p.publish.title}</h2>
            {batch && (lab || items.length > 0) ? (
              <>
                <p className="font-semibold">{p.publish.places(places, batch.students)}</p>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {items.length === 0 ? (
                    <li className="text-danger">{p.publish.noMenu}</li>
                  ) : places < batch.students ? (
                    <li className="text-warning">{p.publish.short(places, batch.students)}</li>
                  ) : (
                    <li className="text-success">{p.publish.enough}</li>
                  )}
                  {unready.length > 0 ? (
                    <li className="text-warning">
                      {p.publish.recipes(unready.map((i) => name(i.dishId)))}
                    </li>
                  ) : null}
                </ul>
              </>
            ) : null}
            {editing?.publishState === 'published' ? (
              <p className="text-sm text-text-muted">{p.publish.published}</p>
            ) : (
              <div role="radiogroup" aria-label={p.publish.group} className="flex flex-col gap-2">
                {(
                  [
                    ['now', p.publish.now, p.publish.nowNote],
                    ['at', p.publish.at, p.publish.atNote],
                    ['draft', p.publish.draft, p.publish.draftNote],
                  ] as const
                ).map(([value, label, note]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={publish === value}
                    onClick={() => setPublish(value)}
                    className={`flex min-h-12 flex-col items-start rounded-md border px-3 py-2 text-left ${
                      publish === value
                        ? 'border-accent bg-accent-soft'
                        : 'border-border bg-surface-raised'
                    }`}
                  >
                    <span className="font-semibold">{label}</span>
                    <span className="text-sm text-text-muted">{note}</span>
                  </button>
                ))}
                {publish === 'at' ? (
                  <PickerField
                    label={p.publish.atLabel}
                    type="datetime-local"
                    value={publishAt}
                    onChange={(e) => setPublishAt(e.target.value)}
                    error={issues.publishAt}
                  />
                ) : null}
              </div>
            )}
            {clash ? (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm"
              >
                <span className="font-semibold text-warning">{p.publish.clash}</span>
                <span>{clash}</span>
                <span className="text-text-muted">{p.publish.clashNote}</span>
                <Button variant="secondary" loading={busy} onClick={() => void save(true)}>
                  {p.publish.bookAnyway}
                </Button>
              </div>
            ) : null}
            <Problem>{problem}</Problem>
            <Button size="lg" wide loading={busy} onClick={() => void save()}>
              {editing ? p.publish.save.edit : p.publish.save[publish]}
            </Button>
          </Card>
          {editing ? (
            <Card className="flex flex-col gap-3 p-5">
              <UploadWindow session={editing} />
              {(editing.kind === 'kitchen_lab' || editing.items.length > 0) &&
              editing.publishState === 'published' ? (
                <Button
                  variant="secondary"
                  onClick={() => void navigate({ to: `/sessions/${editing.id}/live` })}
                >
                  {p.live.open}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                onClick={() => void navigate({ to: `/sessions/${editing.id}/attendance` })}
              >
                {p.edit.attendance}
              </Button>
              <Button
                variant="secondary"
                onClick={() => void navigate({ to: `/sessions/${editing.id}/copy` })}
              >
                <Copy aria-hidden className="size-4" />
                {p.edit.copy}
              </Button>
              <p className="text-sm text-text-muted">{p.edit.cancelNote}</p>
              {cancelling ? (
                <div className="flex flex-col gap-2">
                  <p className="font-semibold">{p.edit.cancelAsk}</p>
                  <div className="flex gap-2">
                    <Button variant="secondary" wide autoFocus onClick={() => setCancelling(false)}>
                      {p.edit.keep}
                    </Button>
                    <Button variant="danger" wide loading={busy} onClick={() => void cancel()}>
                      {p.edit.cancelYes}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="ghost" onClick={() => setCancelling(true)}>
                  {p.edit.cancel}
                </Button>
              )}
            </Card>
          ) : null}
        </div>
      </div>
      {panel ? (
        <DishPanel
          courseId={panel.courseId}
          courseName={courseName(panel.courseId)}
          courses={courses}
          dishes={dishes}
          onMenu={items.map((i) => i.dishId)}
          room={MAX_DISHES - items.length}
          pax={pax}
          canCreate={can(me, 'catalogue.edit')}
          onClose={() => setPanel(null)}
          onAdd={(list) => {
            addDishes(list);
            setPanel(null);
          }}
        />
      ) : null}
      {recipeOf ? (
        <DishSheet
          id={recipeOf}
          edit={can(me, 'catalogue.edit')}
          onClose={() => {
            setRecipeOf(null);
            void queryClient.invalidateQueries({ queryKey: ['catalogue', 'dishes'] });
          }}
        />
      ) : null}
    </>
  );
}

function MenuRow({
  item,
  name,
  recipe,
  practicalPax,
  onChange,
  onRemove,
  onRecipe,
}: {
  item: Item;
  name: string;
  recipe: DishRow['recipe'];
  practicalPax: number | null;
  onChange: (patch: Partial<Item>) => void;
  onRemove: () => void;
  onRecipe: () => void;
}) {
  const [noteOpen, setNoteOpen] = useState(item.note !== '');
  return (
    <li className="flex flex-col gap-2 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1 font-semibold">{name}</span>
        <button
          type="button"
          onClick={onRecipe}
          aria-label={p.menu.completeRecipe(p.menu.recipe[recipe] ?? '', name)}
          className="rounded-pill"
        >
          <Badge tone={recipe === 'complete' ? 'success' : 'warning'}>
            {p.menu.recipe[recipe]}
          </Badge>
        </button>
        <button
          type="button"
          onClick={onRemove}
          aria-label={p.menu.remove(name)}
          className="inline-flex size-11 items-center justify-center rounded-pill text-danger hover:bg-surface-sunken"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          className="w-28"
          label={
            <>
              {p.menu.paxShort}
              <span className="sr-only">{p.menu.paxOf(name)}</span>
            </>
          }
          type="number"
          inputMode="numeric"
          min={1}
          max={500}
          placeholder={p.menu.paxPlaceholder(practicalPax)}
          // Empty is the practical's pax: said in words, not only as a grey number (15 Dec 2026).
          description={item.pax === null && practicalPax !== null ? p.menu.paxSame : undefined}
          value={item.pax ?? ''}
          onChange={(e) => onChange({ pax: e.target.value === '' ? null : Number(e.target.value) })}
        />
        <div className="flex items-end gap-1">
          <Button
            variant="secondary"
            aria-label={p.menu.teamFewer(name)}
            disabled={item.teamSize !== null && item.teamSize <= 1}
            onClick={() => onChange({ teamSize: item.teamSize === null ? 3 : item.teamSize - 1 })}
          >
            <Minus aria-hidden className="size-4" />
          </Button>
          <span className="flex min-h-11 min-w-16 flex-col items-center justify-center text-sm">
            <span className="text-xs text-text-muted">{p.menu.team}</span>
            <span className="tabular font-semibold">{item.teamSize ?? p.menu.anyTeam}</span>
          </span>
          <Button
            variant="secondary"
            aria-label={p.menu.teamMore(name)}
            disabled={item.teamSize !== null && item.teamSize >= 40}
            onClick={() => onChange({ teamSize: item.teamSize === null ? 3 : item.teamSize + 1 })}
          >
            <Plus aria-hidden className="size-4" />
          </Button>
        </div>
        {noteOpen ? null : (
          <Button
            variant="ghost"
            aria-label={p.menu.addNoteFor(name)}
            onClick={() => setNoteOpen(true)}
          >
            <Plus aria-hidden className="size-4" />
            {p.menu.addNote}
          </Button>
        )}
      </div>
      {noteOpen ? (
        <TextField
          label={p.menu.note(name)}
          maxLength={2000}
          value={item.note}
          onChange={(e) => onChange({ note: e.target.value })}
        />
      ) : null}
    </li>
  );
}

/** The most dishes the panel draws at once: past this, a search finds a dish sooner than the eye. */
const PANEL_ROWS = 200;

/** Choosing dishes for a course: search, tick several, see what is on the menu, create by name. */
export function DishPanel({
  courseId,
  courseName,
  courses,
  dishes,
  onMenu,
  room,
  pax,
  canCreate,
  initialSearch = '',
  onWords,
  onClose,
  onAdd,
}: {
  courseId: string | null;
  courseName: string;
  courses: Course[];
  dishes: DishRow[];
  onMenu: string[];
  /** How many more dishes the menu takes. */
  room: number;
  pax: number | null;
  canCreate: boolean;
  initialSearch?: string;
  /** A menu that takes a line the Catalogue does not hold (a function's): writes the name on it. */
  onWords?: (name: string, list: { dishId: string; courseId: string | null }[]) => void;
  onClose: () => void;
  onAdd: (list: { dishId: string; courseId: string | null }[]) => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState(initialSearch);
  const [scope, setScope] = useState<'course' | 'all'>(courseId ? 'course' : 'all');
  const [picked, setPicked] = useState<string[]>([]);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const offered = (id: string | null) => {
    const c = courses.find((x) => x.id === id);
    const parent = courses.find((x) => x.id === c?.parentId);
    return !c || (c.isOffered && parent?.isOffered !== false);
  };
  const needle = search.trim().toLowerCase();
  const shown = dishes
    .filter((d) => d.status === 'active')
    .filter((d) => scope === 'all' || d.courseId === courseId)
    .filter((d) => offered(d.courseId))
    .filter(
      (d) =>
        !needle || d.name.toLowerCase().includes(needle) || d.code.toLowerCase().includes(needle),
    );
  const exact = dishes.some((d) => d.name.toLowerCase() === needle);
  // From "All courses", a dish keeps its own course; one with none goes in the course the panel was
  // opened for, not under "No course" (acceptance, 14 Dec 2026).
  const chosen = () =>
    picked.map((d) => ({
      dishId: d,
      courseId:
        scope === 'course' ? courseId : (dishes.find((x) => x.id === d)?.courseId ?? courseId),
    }));
  async function create() {
    setBusy(true);
    setProblem(undefined);
    try {
      const { id } = await apiJson<{ id: string }>('/api/catalogue/dishes', 'POST', {
        code: codeFor(search.trim()),
        name: search.trim(),
        basePax: pax ?? 4,
        courseId,
        lines: [],
      });
      await queryClient.invalidateQueries({ queryKey: ['catalogue', 'dishes'] });
      onAdd([...chosen(), { dishId: id, courseId }]);
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : t.app.unreachable);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={p.panel.title(courseName)}
    >
      <div className="flex flex-col gap-3">
        <TextField
          label={p.panel.search}
          type="search"
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {courseId ? (
          <Tabs
            value={scope}
            onValueChange={(v) => setScope(v === 'all' ? 'all' : 'course')}
            items={[
              { value: 'course', label: p.panel.thisCourse, content: null },
              { value: 'all', label: p.panel.allCourses, content: null },
            ]}
          />
        ) : null}
        <fieldset className="flex max-h-[50dvh] flex-col overflow-y-auto">
          <legend className="sr-only">{p.panel.choose}</legend>
          {shown.length === 0 ? <p className="py-2 text-text-muted">{p.panel.none}</p> : null}
          {shown.slice(0, PANEL_ROWS).map((d) => {
            const already = onMenu.includes(d.id);
            const checked = already || picked.includes(d.id);
            return (
              <label
                key={d.id}
                className={`flex min-h-12 items-center gap-3 border-b border-border py-2 last:border-b-0 ${already ? 'opacity-60' : 'cursor-pointer'}`}
              >
                <input
                  type="checkbox"
                  className="size-5 accent-[var(--accent)]"
                  checked={checked}
                  disabled={already || (!checked && picked.length >= room)}
                  onChange={(e) =>
                    setPicked((all) =>
                      e.target.checked ? [...all, d.id] : all.filter((x) => x !== d.id),
                    )
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{d.name}</span>
                  <span className="block text-xs text-text-muted">
                    {d.kind === 'activity' ? `${p.panel.activity} · ${d.code}` : d.code}
                  </span>
                </span>
                {already ? (
                  <Badge tone="neutral">{p.panel.onMenu}</Badge>
                ) : (
                  <Badge tone={d.recipe === 'complete' ? 'success' : 'warning'}>
                    {p.menu.recipe[d.recipe]}
                  </Badge>
                )}
              </label>
            );
          })}
          {shown.length > PANEL_ROWS ? (
            <p className="py-2 text-sm text-text-muted">
              {p.panel.more(shown.length - PANEL_ROWS)}
            </p>
          ) : null}
        </fieldset>
        {(canCreate || onWords) && !needle ? (
          <p className="text-sm text-text-muted">{p.panel.missing}</p>
        ) : null}
        {canCreate && needle && !exact ? (
          <div className="flex flex-col gap-1">
            <Button
              variant="secondary"
              loading={busy}
              disabled={picked.length >= room}
              onClick={() => void create()}
            >
              <Plus aria-hidden className="size-4" />
              {p.panel.create(search.trim())}
            </Button>
            <span className="text-xs text-text-muted">{p.panel.createHint}</span>
          </div>
        ) : null}
        {onWords && needle && !exact ? (
          <div className="flex flex-col gap-1">
            <Button
              variant="secondary"
              disabled={picked.length >= room}
              onClick={() => onWords(search.trim().slice(0, 120), chosen())}
            >
              {p.panel.words(search.trim())}
            </Button>
            <span className="text-xs text-text-muted">{p.panel.wordsHint}</span>
          </div>
        ) : null}
        <Problem>{problem}</Problem>
        <Button size="lg" wide disabled={picked.length === 0} onClick={() => onAdd(chosen())}>
          {p.panel.add(picked.length)}
        </Button>
      </div>
    </Sheet>
  );
}

/** Starting the menu from text or from a past practical. */
function StartFrom({
  courses,
  dishes,
  onMenu,
  onAdd,
  onPax,
  onDay,
}: {
  courses: Course[];
  dishes: DishRow[];
  onMenu: string[];
  onAdd: (list: { dishId: string; courseId: string | null }[]) => number;
  onPax: (pax: number) => void;
  onDay: (day: string) => void;
}) {
  const [tab, setTab] = useState('paste');
  return (
    <Card className="flex flex-col gap-3 p-5">
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          {
            value: 'paste',
            label: p.start.paste,
            content: (
              <PasteMenu
                courses={courses}
                dishes={dishes}
                onMenu={onMenu}
                onAdd={onAdd}
                onPax={onPax}
                onDay={onDay}
              />
            ),
          },
          { value: 'copy', label: p.start.copy, content: <CopyPast /> },
        ]}
      />
    </Card>
  );
}

function PasteMenu({
  courses,
  dishes,
  onMenu,
  onAdd,
  onPax,
  onDay,
}: {
  courses: Course[];
  dishes: DishRow[];
  onMenu: string[];
  onAdd: (list: { dishId: string; courseId: string | null }[]) => number;
  onPax: (pax: number) => void;
  onDay: (day: string) => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const menu = useMemo(() => readMenu(text, courses, dishes), [text, courses, dishes]);
  const usable = menu.items.filter(
    (i) =>
      i.status !== 'not_offered' &&
      i.status !== 'no_course' &&
      !(i.dishId && onMenu.includes(i.dishId)),
  );
  const courseCount = new Set(usable.map((i) => i.courseId)).size;
  async function add() {
    setBusy(true);
    setProblem(undefined);
    try {
      const list: { dishId: string; courseId: string | null }[] = [];
      for (const i of usable) {
        // A dish not in the recipes is made by name, with no recipe yet.
        const dishId =
          i.dishId ??
          (
            await apiJson<{ id: string }>('/api/catalogue/dishes', 'POST', {
              code: codeFor(i.name),
              name: i.name,
              basePax: menu.pax ?? 4,
              courseId: i.courseId,
              lines: [],
            })
          ).id;
        list.push({ dishId, courseId: i.courseId });
      }
      await queryClient.invalidateQueries({ queryKey: ['catalogue', 'dishes'] });
      const added = onAdd(list);
      if (menu.pax) onPax(menu.pax);
      if (menu.date) onDay(menu.date);
      setNotice(p.start.added(added));
      setText('');
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : t.app.unreachable);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-3 pt-3">
      <Notice>{notice}</Notice>
      <TextAreaField
        label={p.start.pasteLabel}
        description={p.start.pasteHint}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setNotice(undefined);
        }}
        rows={8}
      />
      {menu.items.length > 0 ? (
        <>
          <p className="text-sm font-semibold">
            {p.start.read(usable.length, courseCount)}
            {menu.date ? p.start.dated(dayLabel(menu.date)) : ''}
            {menu.pax ? p.start.paxed(menu.pax) : ''}
          </p>
          <ul className="flex max-h-72 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border">
            {menu.items.map((i) => {
              const status = i.dishId && onMenu.includes(i.dishId) ? 'onMenu' : i.status;
              const tone =
                status === 'ready'
                  ? 'text-success'
                  : status === 'not_offered' || status === 'no_course'
                    ? 'text-danger'
                    : 'text-warning';
              return (
                <li key={i.name} className="flex flex-col px-3 py-2 text-sm">
                  <span className="font-semibold">{i.name}</span>
                  <span className={`text-xs ${tone}`}>
                    {p.start.status[status]}
                    {i.fixedFrom ? p.start.fixed(i.fixedFrom) : ''}
                  </span>
                </li>
              );
            })}
          </ul>
          <Problem>{problem}</Problem>
          <Button wide loading={busy} disabled={usable.length === 0} onClick={() => void add()}>
            {p.start.addAll(usable.length)}
          </Button>
        </>
      ) : null}
    </div>
  );
}

function CopyPast() {
  const navigate = useNavigate();
  const past = useQuery({
    queryKey: ['sessions', 'past', 'copy'],
    queryFn: () => apiJson<{ sessions: Session[] }>('/api/sessions?range=past'),
  });
  const rows = (past.data?.sessions ?? []).filter((x) => x.kind === 'kitchen_lab').slice(0, 10);
  return (
    <div className="flex flex-col gap-2 pt-3">
      <p className="text-sm text-text-muted">{p.start.copyHint}</p>
      {past.isPending ? <LoadingList rows={3} label={p.loading} /> : null}
      {past.error ? (
        <ErrorState
          title={navigator.onLine ? p.unreachable : p.offline}
          onRetry={() => void past.refetch()}
          retryLabel={t.app.retry}
        />
      ) : null}
      {past.data && rows.length === 0 ? <p className="text-text-muted">{p.start.noPast}</p> : null}
      <ul className="flex flex-col gap-2">
        {rows.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              aria-label={p.start.copyIt(`${sessionTitle(x)} ${dayLabel(x.scheduledOn)}`)}
              onClick={() => void navigate({ to: `/sessions/${x.id}/copy` })}
              className="flex min-h-14 w-full flex-col rounded-md border border-border px-3 py-2 text-left hover:bg-surface-sunken"
            >
              <span className="font-semibold">
                {dayLabel(x.scheduledOn)} · {x.batchName}
              </span>
              <span className="text-sm text-text-muted">
                {[x.labName, x.dishes.map((d) => d.name).join(', ')].filter(Boolean).join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
