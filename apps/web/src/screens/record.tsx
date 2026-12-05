// The record editor (J4): one student's sheet for one dish. The header and ingredient lines start
// from the catalogue; every change saves itself within two seconds, and the screen says whether
// it reached the server. The screen stays awake while it is open. Loaded when opened.
import { formatQuantity, normalizeName, scaleQuantity } from '@praxis/shared';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  IngredientLine,
  LoadingList,
  PageHeader,
  PhotoGrid,
  SelectField,
  Sheet,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, Minus, PencilLine, Plus, Send, Trash2 } from 'lucide-react';
import { memo, startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, type Bootstrap, type Me } from '../api.ts';
import { r } from '../messages-records.ts';
import { t } from '../messages.ts';
import { uploadPhoto, type Photo } from '../photo.ts';
import { Shell } from '../shell.tsx';

interface ServerLine {
  id: string;
  ingredientId: string | null;
  ingredientName: string;
  request: { id: string; status: string } | null;
  quantity: number | null;
  baseQuantity: number | null;
  unitId: string | null;
  miseEnPlace: string | null;
  isManual: boolean;
}
interface Line extends Omit<ServerLine, 'id'> {
  key: number;
  id?: string;
  /** The name and item as last saved: sent while the field is being retyped. */
  savedName?: string;
  savedIngredientId?: string | null;
  /** Ask the catalogue for this free-text name: set when the student leaves the field. */
  requestIt?: boolean;
}
export interface RecordData {
  id: string;
  sessionId: string;
  dishId: string;
  sheetNo: number;
  recordOn: string;
  semesterNo: number | null;
  basePax: number;
  pax: number;
  cookingTimeMin: number | null;
  temperatureC: number | null;
  dishName: string;
  method: string;
  notes: string;
  yieldPortions: number | null;
  portionSize: number | null;
  portionUnitId: string | null;
  status: string;
  canEdit: boolean;
  lines: ServerLine[];
  notice?: string | null;
  submittedAt: string | null;
  signoffName: string | null;
  isLate: boolean;
  photos: Photo[];
}
interface Unit {
  id: string;
  code: string;
  name: string;
}
interface Ingredient {
  id: string;
  name: string;
  aliases: string[];
  defaultUnitId: string;
}
type Header = Pick<
  RecordData,
  | 'recordOn'
  | 'pax'
  | 'cookingTimeMin'
  | 'temperatureC'
  | 'yieldPortions'
  | 'portionSize'
  | 'portionUnitId'
  | 'method'
  | 'notes'
>;
type SaveState = 'saved' | 'waiting' | 'saving' | 'offline' | 'failed';
type FieldErrors = Partial<Record<keyof Header, string>>;

const SAVE_AFTER_MS = 800;
const SAVE_WITHIN_MS = 1500;
const LEAVE_WAIT_MS = 4000;
// The most a college can allow per dish; the server holds each college to its own limit.
const MAX_PHOTOS = 10;
const MAX_LINES = 200;
const HEADER_KEYS = new Set<string>([
  'recordOn',
  'pax',
  'cookingTimeMin',
  'temperatureC',
  'yieldPortions',
  'portionSize',
  'portionUnitId',
  'method',
  'notes',
]);
const isHeaderKey = (key: string): key is keyof Header => HEADER_KEYS.has(key);
function withoutKeys<T extends object>(value: T, keys: readonly string[]): T {
  const copy = { ...value };
  for (const key of keys) Reflect.deleteProperty(copy, key);
  return copy;
}
const wholeIn = (value: number | null, min: number, max: number) =>
  value === null || (Number.isInteger(value) && value >= min && value <= max);

/** The API's limits, checked here so one bad value never holds back the rest. */
function headerProblem(key: keyof Header, value: Header[keyof Header]): string | undefined {
  const n = typeof value === 'number' || value === null ? value : null;
  switch (key) {
    case 'cookingTimeMin':
      return wholeIn(n, 0, 1440) ? undefined : r.limits.time;
    case 'temperatureC':
      return wholeIn(n, -40, 400) ? undefined : r.limits.temperature;
    case 'yieldPortions':
      return wholeIn(n, 0, 5000) ? undefined : r.limits.yield;
    case 'portionSize':
      return n === null || (n >= 0.01 && n <= 99_999) ? undefined : r.limits.portion;
    case 'recordOn':
      return typeof value === 'string' && value >= '2000-01-01' && value <= '2100-12-31'
        ? undefined
        : r.limits.date;
    default:
      return undefined;
  }
}

/** Whether a save left a line as it was on the screen. */
function sameLine(a: Line, b: Line): boolean {
  return (
    a.id === b.id &&
    a.savedName === b.savedName &&
    a.savedIngredientId === b.savedIngredientId &&
    a.baseQuantity === b.baseQuantity &&
    a.isManual === b.isManual &&
    a.ingredientId === b.ingredientId &&
    a.ingredientName === b.ingredientName &&
    a.request?.id === b.request?.id &&
    a.request?.status === b.request?.status &&
    a.requestIt === b.requestIt
  );
}

/** Lines the API would refuse, by key: a quantity out of range or without its unit. */
function checkLines(lines: Line[]): Record<number, Record<string, string>> {
  const problems: Record<number, Record<string, string>> = {};
  for (const l of lines) {
    if (l.quantity !== null && !(l.quantity >= 0.001 && l.quantity <= 999_999))
      problems[l.key] = { quantity: r.limits.quantity };
    else if (l.quantity !== null && !l.unitId) problems[l.key] = { unitId: r.limits.unit };
  }
  return problems;
}
const numberOrNull = (text: string) => (text.trim() === '' ? null : Number(text));
const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

export default function RecordScreen({ data, me, id }: { data: Bootstrap; me: Me; id: string }) {
  const record = useQuery({
    queryKey: ['record', id],
    queryFn: () => apiJson<RecordData>(`/api/records/${id}`),
    // The editor owns the record while it is open: a background refetch would overwrite typing.
    // Dropped when it closes, so opening it again loads what was saved.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const units = useQuery({
    queryKey: ['catalogue', 'units'],
    queryFn: () => apiJson<Unit[]>('/api/catalogue/units'),
    staleTime: 600_000,
  });
  const ingredients = useQuery({
    queryKey: ['catalogue', 'ingredients', '', false],
    queryFn: () => apiJson<Ingredient[]>('/api/catalogue/ingredients'),
    staleTime: 60_000,
  });
  let body;
  if (record.error instanceof ApiError && record.error.status === 404) {
    body = <EmptyState title={r.notFound} />;
  } else if (record.error || units.error || ingredients.error) {
    body = (
      <ErrorState
        title={navigator.onLine ? r.unreachable : t.app.offlineAction}
        onRetry={() => void Promise.all([record.refetch(), units.refetch(), ingredients.refetch()])}
        retryLabel={t.app.retry}
      />
    );
  } else if (!record.data || !units.data || !ingredients.data) {
    body = <LoadingList rows={5} label={r.loading} />;
  } else if (record.data.canEdit) {
    body = (
      <Editor
        record={record.data}
        units={units.data}
        ingredients={ingredients.data}
        studentName={me.name}
      />
    );
  } else {
    body = <ReadOnly record={record.data} units={units.data} />;
  }
  return (
    <Shell data={data} me={me} active="home">
      <PageHeader
        eyebrow={record.data ? r.sheet(record.data.sheetNo) : undefined}
        title={record.data?.dishName ?? r.loading}
      />
      {body}
    </Shell>
  );
}

/** Keeps the screen on while the editor is open (J4): cooks have their hands full. */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let ended = false;
    const take = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (ended) void lock.release();
      } catch {
        // Refused (battery saver, no support): the editor works without it.
      }
    };
    void take();
    // The browser drops the lock when the page is hidden; take it again on return.
    document.addEventListener('visibilitychange', take);
    return () => {
      ended = true;
      document.removeEventListener('visibilitychange', take);
      void lock?.release();
    };
  }, []);
}

function Editor({
  record,
  units,
  ingredients,
  studentName,
}: {
  record: RecordData;
  units: Unit[];
  ingredients: Ingredient[];
  studentName: string;
}) {
  useWakeLock();
  const queryClient = useQueryClient();
  const submitting = useAction();
  const [confirming, setConfirming] = useState(false);
  const [header, setHeader] = useState<Header>(() => ({
    recordOn: record.recordOn,
    pax: record.pax,
    cookingTimeMin: record.cookingTimeMin,
    temperatureC: record.temperatureC,
    yieldPortions: record.yieldPortions,
    portionSize: record.portionSize,
    portionUnitId: record.portionUnitId,
    method: record.method,
    notes: record.notes,
  }));
  const [lines, setLines] = useState<Line[]>(() =>
    record.lines.map((l, key) => ({ ...l, key, savedName: l.ingredientName })),
  );
  const [state, setState] = useState<SaveState>('saved');
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // What cannot be saved yet, against its field: the header's by name, each line's by its key.
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [lineErrors, setLineErrors] = useState<Record<number, Record<string, string>>>({});
  const nextKey = useRef(record.lines.length);
  const latest = useRef(lines);
  latest.current = lines;
  const dirtyHeader = useRef<Partial<Header>>({});
  const dirtyLines = useRef(false);
  const running = useRef<Promise<boolean> | null>(null);
  const firstChange = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A value held back because it cannot be saved is unsaved too.
  const heldBack = Object.keys(fieldErrors).length > 0 || Object.keys(lineErrors).length > 0;
  const heldBackNow = useRef(heldBack);
  heldBackNow.current = heldBack;
  const unsaved = () =>
    Object.keys(dirtyHeader.current).length > 0 ||
    dirtyLines.current ||
    running.current !== null ||
    heldBackNow.current;

  // Built once: a college can have thousands of ingredients, and typing must stay instant.
  const byName = useMemo(() => {
    const map = new Map<string, Ingredient>();
    for (const i of ingredients) {
      map.set(normalizeName(i.name), i);
      for (const alias of i.aliases) map.set(alias, i);
    }
    return map;
  }, [ingredients]);
  const unitOptions = useMemo(
    () => [{ value: '', label: r.noUnit }, ...units.map((u) => ({ value: u.id, label: u.code }))],
    [units],
  );
  const datalist = useMemo(
    () => (
      <datalist id="ingredient-names">
        {ingredients.map((i) => (
          <option key={i.id} value={i.name} />
        ))}
      </datalist>
    ),
    [ingredients],
  );

  /** One save: the header patch and the ingredient table, each on its own, as they are now. */
  async function saveOnce(): Promise<boolean> {
    const patch = dirtyHeader.current;
    const sendLines = dirtyLines.current;
    // Taken together, so the lines sent belong to the pax sent.
    const snapshot = latest.current;
    dirtyHeader.current = {};
    dirtyLines.current = false;
    firstChange.current = null;
    setState('saving');
    setProblem(undefined);
    let ok = true;
    if (Object.keys(patch).length > 0) {
      try {
        await apiJson(`/api/records/${record.id}`, 'PATCH', patch);
        setFieldErrors((errors) => withoutKeys(errors, Object.keys(patch)));
      } catch (error) {
        ok = false;
        dirtyHeader.current = { ...patch, ...dirtyHeader.current };
        refused(error, []);
      }
    }
    if (sendLines) {
      const checked = checkLines(snapshot);
      if (Object.keys(checked).length > 0) {
        // A line that cannot be saved holds the table back, and says why; the rest still saves.
        ok = false;
        dirtyLines.current = true;
        setLineErrors(checked);
        setProblem(r.save.check);
      } else {
        const sent = snapshot.filter((l) => l.ingredientName.trim() || l.savedName);
        try {
          const saved = await apiJson<RecordData>(`/api/records/${record.id}/lines`, 'PUT', {
            lines: sent.map((l) => {
              const named = l.ingredientName.trim() !== '';
              return {
                ...(l.id ? { id: l.id } : {}),
                // A name being retyped is sent as last saved, with the item it had.
                ingredientId: named ? l.ingredientId : (l.savedIngredientId ?? null),
                ingredientName: named ? l.ingredientName : l.savedName,
                quantity: l.quantity,
                unitId: l.unitId,
                miseEnPlace: l.miseEnPlace?.trim() ? l.miseEnPlace.trim() : null,
                isManual: l.isManual,
                requestIt: l.requestIt === true,
              };
            }),
          });
          setLineErrors({});
          setNotice(saved.notice ?? undefined);
          // New lines learn their ids; a name left alone learns whether it matched the catalogue.
          setLines((all) =>
            all.map((l) => {
              const i = sent.findIndex((x) => x.key === l.key);
              const server = saved.lines[i];
              const sentName = sent[i]?.ingredientName ?? '';
              if (i < 0 || !server) return l;
              const untouched = sentName.trim() !== '' && l.ingredientName === sentName;
              const next: Line = {
                ...l,
                id: server.id,
                savedName: server.ingredientName,
                savedIngredientId: server.ingredientId,
                baseQuantity: server.baseQuantity,
                isManual: l.isManual || server.isManual,
                ...(untouched
                  ? {
                      ingredientId: server.ingredientId,
                      ingredientName: server.ingredientName,
                      request: server.request,
                      // Answered only if this save asked; one asked for meanwhile still goes.
                      requestIt: sent[i]?.requestIt ? false : l.requestIt,
                    }
                  : {}),
              };
              // The same object when nothing changed, so a save does not redraw every row.
              return sameLine(l, next) ? l : next;
            }),
          );
        } catch (error) {
          ok = false;
          dirtyLines.current = true;
          refused(error, sent);
        }
      }
    }
    const waiting = Object.keys(dirtyHeader.current).length > 0 || dirtyLines.current;
    setState(ok ? (waiting ? 'waiting' : 'saved') : navigator.onLine ? 'failed' : 'offline');
    return ok;
  }

  /** What the server refused, against the field it names. */
  function refused(error: unknown, sent: Line[]) {
    if (!(error instanceof ApiError)) return;
    if (error.status < 500) setProblem(error.message);
    const forHeader: FieldErrors = {};
    const byLine: Record<number, Record<string, string>> = {};
    for (const [path, message] of Object.entries(error.issues)) {
      const [first, index, field] = path.split('.');
      const line = first === 'lines' && index !== undefined ? sent[Number(index)] : undefined;
      if (line && field) byLine[line.key] = { ...byLine[line.key], [field]: message };
      else if (first && isHeaderKey(first)) forHeader[first] = message;
    }
    setFieldErrors((errors) => ({ ...errors, ...forHeader }));
    if (Object.keys(byLine).length > 0) setLineErrors(byLine);
  }

  /** Saves what waits; a second call during a save runs once that one ends. */
  function flush(): Promise<boolean> {
    clearTimeout(timer.current);
    if (running.current) return running.current.then(() => flush());
    const waiting =
      Object.keys(dirtyHeader.current).length > 0 || dirtyLines.current || running.current !== null;
    if (!waiting) {
      setState('saved');
      return Promise.resolve(true);
    }
    if (!navigator.onLine) {
      setState('offline');
      return Promise.resolve(false);
    }
    const work = saveOnce().finally(() => {
      running.current = null;
    });
    running.current = work;
    // Changes made during the save go next; after a failure, wait for the next change or retry.
    return work.then((ok) =>
      ok && (Object.keys(dirtyHeader.current).length > 0 || dirtyLines.current) ? flush() : ok,
    );
  }

  /** At most 0.8 s after the last change, and never more than 1.5 s after the first (J4.8). */
  const schedule = () => {
    setState('waiting');
    const now = Date.now();
    firstChange.current ??= now;
    const wait = Math.max(0, Math.min(SAVE_AFTER_MS, SAVE_WITHIN_MS - (now - firstChange.current)));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), wait);
  };
  // Back online: save what waited.
  useEffect(() => {
    const online = () => void flush();
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('online', online);
      clearTimeout(timer.current);
    };
    // flush reads refs only, so the first one is as good as any.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Leaving the editor inside the app saves first; if it cannot (no network, a refused value),
  // the student is asked. Closing the tab with changes waiting asks too.
  const leaving = useBlocker({
    shouldBlockFn: async () => {
      if (!unsaved()) return false;
      // A save on a weak connection gets a few seconds, then the student decides.
      await Promise.race([flush(), new Promise((done) => setTimeout(done, LEAVE_WAIT_MS))]);
      return unsaved();
    },
    enableBeforeUnload: unsaved,
    withResolver: true,
  });

  // Stable handlers for the header, so its parts redraw only when their own values change. They
  // read the latest header from a ref, and a second change before a render builds on the first.
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;
  const headerRef = useRef(header);
  headerRef.current = header;
  const fieldActions = useMemo<FieldActions>(() => {
    const set: FieldActions['set'] = (key, value) => {
      const next = { ...headerRef.current, [key]: value };
      headerRef.current = next;
      setHeader(next);
      // The portion size and its unit go together, or not at all.
      const keys: (keyof Header)[] =
        key === 'portionSize' || key === 'portionUnitId' ? ['portionSize', 'portionUnitId'] : [key];
      const problems: FieldErrors = {};
      for (const k of keys) {
        const message = headerProblem(k, next[k]);
        if (message) problems[k] = message;
      }
      if (
        keys.length === 2 &&
        !problems.portionSize &&
        (next.portionSize === null) !== (next.portionUnitId === null)
      )
        problems.portionUnitId = r.limits.portionPair;
      setFieldErrors((errors) => ({ ...withoutKeys(errors, keys), ...problems }));
      if (Object.keys(problems).length > 0) {
        // Not sent until it can be saved; whatever else waits still goes.
        dirtyHeader.current = withoutKeys(dirtyHeader.current, keys);
        return;
      }
      for (const k of keys) dirtyHeader.current = { ...dirtyHeader.current, [k]: next[k] };
      scheduleRef.current();
    };
    return {
      set,
      // The method and notes keep their own text while typed; only the save needs it.
      text: (key, value) => {
        dirtyHeader.current = { ...dirtyHeader.current, [key]: value };
        scheduleRef.current();
      },
      pax: (pax) => {
        if (!Number.isInteger(pax) || pax < 1 || pax > 500) return;
        set('pax', pax);
        // The server rescales the same way; doing it here shows it straight after. As a
        // transition, so the tap paints at once even when sixty lines change.
        startTransition(() =>
          setLines((all) =>
            all.map((l) => {
              if (l.isManual || l.baseQuantity === null) return l;
              const quantity = scaleQuantity(l.baseQuantity, record.basePax, pax);
              // React may run this again after each keystroke: unchanged lines stay the same
              // object, so only rows whose quantity really changed are drawn again.
              return quantity === l.quantity ? l : { ...l, quantity };
            }),
          ),
        );
      },
    };
  }, [record.basePax]);
  const changeLines = (update: (all: Line[]) => Line[]) => {
    setLines(update);
    dirtyLines.current = true;
    schedule();
  };
  // Stable across renders, so a line row re-renders only when its own line changes.
  const actions = useMemo<LineActions>(() => {
    const changeAll = (update: (all: Line[]) => Line[]) => {
      setLines(update);
      dirtyLines.current = true;
      scheduleRef.current();
    };
    return {
      change: (key, patch) =>
        changeAll((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l))),
      rename: (key, name) => {
        const match = byName.get(normalizeName(name));
        changeAll((all) =>
          all.map((l) =>
            l.key === key
              ? {
                  ...l,
                  ingredientName: name,
                  ingredientId: match?.id ?? null,
                  // A different word is a new question: its old request (turned down, or
                  // waiting) no longer applies, and leaving the field asks again.
                  request:
                    !match && normalizeName(name) === normalizeName(l.savedName ?? '')
                      ? l.request
                      : null,
                  requestIt: false,
                  unitId: l.unitId ?? match?.defaultUnitId ?? null,
                }
              : l,
          ),
        );
      },
      move: (index, by) =>
        changeAll((all) => {
          const next = [...all];
          const [line] = next.splice(index, 1);
          if (line) next.splice(index + by, 0, line);
          return next;
        }),
      remove: (key) => changeAll((all) => all.filter((x) => x.key !== key)),
      ask: (key) =>
        changeAll((all) =>
          all.map((l) =>
            l.key === key && !l.ingredientId && !l.request && l.ingredientName.trim()
              ? { ...l, requestIt: true }
              : l,
          ),
        ),
    };
  }, [byName]);
  const addLine = () => {
    const key = nextKey.current++;
    changeLines((all) => [
      ...all,
      {
        key,
        ingredientId: null,
        ingredientName: '',
        request: null,
        quantity: null,
        baseQuantity: null,
        unitId: null,
        miseEnPlace: null,
        isManual: true,
      },
    ]);
  };

  return (
    <div className="flex flex-col gap-5">
      <Sheet
        open={leaving.status === 'blocked'}
        onOpenChange={(open) => (open ? undefined : leaving.reset?.())}
        title={r.save.leaveTitle}
        description={r.save.leave}
      >
        <div className="flex flex-col gap-2">
          <Button wide onClick={() => leaving.reset?.()}>
            {r.save.stay}
          </Button>
          <Button variant="danger" wide onClick={() => leaving.proceed?.()}>
            {r.save.leaveAnyway}
          </Button>
        </div>
      </Sheet>
      <Notice>{notice}</Notice>
      <SaveStatus
        state={heldBack && state === 'saved' ? 'failed' : state}
        problem={heldBack && state === 'saved' ? r.save.held : problem}
        onRetry={() => void flush()}
      />
      <HeaderCard
        header={header}
        errors={fieldErrors}
        basePax={record.basePax}
        actions={fieldActions}
      />

      <Card className="flex flex-col gap-4 p-5">
        <h2 className="font-display text-lg font-semibold">{r.lines}</h2>
        {lines.length === 0 ? <p className="text-text-muted">{r.noLines}</p> : null}
        {datalist}
        <ol className="flex flex-col gap-3">
          {lines.map((l, i) => (
            <LineRow
              key={l.key}
              line={l}
              index={i}
              last={i === lines.length - 1}
              unitOptions={unitOptions}
              actions={actions}
              errors={lineErrors[l.key]}
            />
          ))}
        </ol>
        <Button variant="secondary" onClick={addLine} disabled={lines.length >= MAX_LINES}>
          <Plus aria-hidden className="size-4" />
          {r.add}
        </Button>
        {lines.length >= MAX_LINES ? <p className="text-sm text-text-muted">{r.full}</p> : null}
      </Card>

      <DishCard
        method={record.method}
        notes={record.notes}
        yieldPortions={header.yieldPortions}
        portionSize={header.portionSize}
        portionUnitId={header.portionUnitId}
        errors={fieldErrors}
        units={units}
        actions={fieldActions}
      />
      <Photos recordId={record.id} initial={record.photos} />
      <Button size="lg" wide onClick={() => setConfirming(true)}>
        <Send aria-hidden className="size-4" />
        {r.submit.action}
      </Button>
      <Sheet
        open={confirming}
        onOpenChange={setConfirming}
        title={r.submit.title}
        description={r.submit.lead(studentName)}
      >
        <div className="flex flex-col gap-3">
          {Object.entries(submitting.issues).length > 0 ? (
            <ul className="list-disc pl-5 text-sm text-danger">
              {Object.entries(submitting.issues).map(([path, message]) => (
                <li key={path}>{message}</li>
              ))}
            </ul>
          ) : null}
          <Problem>{submitting.error}</Problem>
          <Button
            size="lg"
            wide
            loading={submitting.busy}
            onClick={() =>
              void submitting.run(async () => {
                // Everything typed reaches the server before the sheet is signed off.
                await flush();
                if (unsaved()) {
                  submitting.setError(r.submit.notSaved);
                  return;
                }
                const done = await apiJson<RecordData>(`/api/records/${record.id}/submit`, 'POST');
                // The screen shows the signed-off record from here on.
                queryClient.setQueryData(['record', record.id], done);
              })
            }
          >
            {r.submit.confirm}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

/** The header's handlers, stable for the life of the editor. */
interface FieldActions {
  set: <K extends keyof Header>(key: K, value: Header[K]) => void;
  text: (key: 'method' | 'notes', value: string) => void;
  pax: (pax: number) => void;
}

const HeaderCard = memo(function HeaderCard({
  header,
  errors,
  basePax,
  actions,
}: {
  header: Header;
  errors: FieldErrors;
  basePax: number;
  actions: FieldActions;
}) {
  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{r.header}</h2>
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label={r.date}
          type="date"
          value={header.recordOn}
          onChange={(e) => e.target.value && actions.set('recordOn', e.target.value)}
          error={errors.recordOn}
        />
        <div className="flex flex-col gap-1.5">
          <div className="flex items-end gap-1">
            <Button
              variant="secondary"
              aria-label={r.fewer}
              onClick={() => actions.pax(header.pax - 1)}
              disabled={header.pax <= 1}
            >
              <Minus aria-hidden className="size-4" />
            </Button>
            <TextField
              className="min-w-0 flex-1"
              label={r.pax}
              type="number"
              inputMode="numeric"
              min={1}
              max={500}
              value={header.pax}
              onChange={(e) => actions.pax(Number(e.target.value))}
            />
            <Button
              variant="secondary"
              aria-label={r.more}
              onClick={() => actions.pax(header.pax + 1)}
              disabled={header.pax >= 500}
            >
              <Plus aria-hidden className="size-4" />
            </Button>
          </div>
        </div>
        <TextField
          label={r.time}
          type="number"
          inputMode="numeric"
          min={0}
          max={1440}
          step={1}
          value={header.cookingTimeMin ?? ''}
          onChange={(e) => actions.set('cookingTimeMin', numberOrNull(e.target.value))}
          error={errors.cookingTimeMin}
        />
        <TextField
          label={r.temperature}
          type="number"
          inputMode="numeric"
          min={-40}
          max={400}
          step={1}
          value={header.temperatureC ?? ''}
          onChange={(e) => actions.set('temperatureC', numberOrNull(e.target.value))}
          error={errors.temperatureC}
        />
      </div>
      <p className="text-sm text-text-muted">{r.paxHint(basePax)}</p>
    </Card>
  );
});

const DishCard = memo(function DishCard({
  method,
  notes,
  yieldPortions,
  portionSize,
  portionUnitId,
  errors,
  units,
  actions,
}: {
  method: string;
  notes: string;
  yieldPortions: number | null;
  portionSize: number | null;
  portionUnitId: string | null;
  errors: FieldErrors;
  units: Unit[];
  actions: FieldActions;
}) {
  return (
    <Card className="flex flex-col gap-4 p-5">
      <OwnText
        label={r.method}
        description={r.methodHint}
        initial={method}
        maxLength={20_000}
        onType={(value) => actions.text('method', value)}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label={r.yield}
          type="number"
          inputMode="numeric"
          min={0}
          max={5000}
          step={1}
          value={yieldPortions ?? ''}
          onChange={(e) => actions.set('yieldPortions', numberOrNull(e.target.value))}
          error={errors.yieldPortions}
        />
        <TextField
          label={r.portion}
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={portionSize ?? ''}
          onChange={(e) => actions.set('portionSize', numberOrNull(e.target.value))}
          error={errors.portionSize}
        />
        <SelectField
          label={r.portionUnit}
          value={portionUnitId ?? ''}
          onChange={(e) => actions.set('portionUnitId', e.target.value || null)}
          error={errors.portionUnitId}
          options={[
            { value: '', label: r.none },
            ...units.map((u) => ({ value: u.id, label: u.code })),
          ]}
        />
      </div>
      <OwnText
        label={r.notes}
        initial={notes}
        maxLength={4000}
        onType={(value) => actions.text('notes', value)}
      />
    </Card>
  );
});

/** A long text that keeps its own value while typed, so typing redraws only this field. */
function OwnText({
  label,
  description,
  initial,
  maxLength,
  onType,
}: {
  label: string;
  description?: string;
  initial: string;
  maxLength: number;
  onType: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <TextAreaField
      label={label}
      description={description}
      value={value}
      maxLength={maxLength}
      onChange={(e) => {
        setValue(e.target.value);
        onType(e.target.value);
      }}
    />
  );
}

interface LineActions {
  change: (key: number, patch: Partial<Line>) => void;
  rename: (key: number, name: string) => void;
  move: (index: number, by: -1 | 1) => void;
  remove: (key: number) => void;
  /** The student left a name that is not in the catalogue: ask for it. */
  ask: (key: number) => void;
}

const LineRow = memo(function LineRow({
  line: l,
  index: i,
  last,
  unitOptions,
  actions,
  errors,
}: {
  line: Line;
  index: number;
  last: boolean;
  unitOptions: { value: string; label: string }[];
  actions: LineActions;
  errors: Record<string, string> | undefined;
}) {
  // Each part takes plain values and is memoised on its own: when pax changes, sixty rows change
  // but only their quantity field is drawn again.
  return (
    // Rows off screen skip layout and paint: sixty of them on a slow phone.
    <li className="flex flex-col gap-2 rounded-md border border-border p-3 [contain-intrinsic-size:auto_15rem] [content-visibility:auto]">
      <NameField
        lineKey={l.key}
        index={i}
        name={l.ingredientName}
        linked={l.ingredientId !== null}
        requestStatus={l.request?.status ?? null}
        error={errors?.ingredientName}
        actions={actions}
      />
      <div className="grid grid-cols-2 gap-2">
        <QuantityField
          lineKey={l.key}
          quantity={l.quantity}
          error={errors?.quantity}
          actions={actions}
        />
        <UnitField
          lineKey={l.key}
          unitId={l.unitId}
          unitOptions={unitOptions}
          error={errors?.unitId}
          actions={actions}
        />
      </div>
      <MiseField lineKey={l.key} mise={l.miseEnPlace} actions={actions} />
      <LineControls
        lineKey={l.key}
        index={i}
        last={last}
        marked={l.isManual && l.baseQuantity !== null}
        actions={actions}
      />
    </li>
  );
});

const NameField = memo(function NameField({
  lineKey,
  index,
  name,
  linked,
  requestStatus,
  error,
  actions,
}: {
  lineKey: number;
  index: number;
  name: string;
  linked: boolean;
  requestStatus: string | null;
  error: string | undefined;
  actions: LineActions;
}) {
  return (
    <>
      <TextField
        label={r.ingredient(index + 1)}
        list="ingredient-names"
        autoComplete="off"
        value={name}
        onChange={(e) => actions.rename(lineKey, e.target.value)}
        onBlur={() => {
          if (!linked && requestStatus === null && name.trim()) actions.ask(lineKey);
        }}
        description={linked ? undefined : r.ingredientHint}
        error={error}
      />
      {requestStatus !== null && !linked ? (
        <Badge tone={requestStatus === 'rejected' ? 'danger' : 'warning'}>
          {requestStatus === 'rejected' ? r.rejected : r.requested}
        </Badge>
      ) : null}
    </>
  );
});

const QuantityField = memo(function QuantityField({
  lineKey,
  quantity,
  error,
  actions,
}: {
  lineKey: number;
  quantity: number | null;
  error: string | undefined;
  actions: LineActions;
}) {
  return (
    <TextField
      label={r.quantity}
      type="number"
      inputMode="decimal"
      min={0}
      step="any"
      value={quantity ?? ''}
      onChange={(e) =>
        actions.change(lineKey, { quantity: numberOrNull(e.target.value), isManual: true })
      }
      error={error}
    />
  );
});

const UnitField = memo(function UnitField({
  lineKey,
  unitId,
  unitOptions,
  error,
  actions,
}: {
  lineKey: number;
  unitId: string | null;
  unitOptions: { value: string; label: string }[];
  error: string | undefined;
  actions: LineActions;
}) {
  return (
    <SelectField
      label={r.unit}
      value={unitId ?? ''}
      onChange={(e) => actions.change(lineKey, { unitId: e.target.value || null })}
      options={unitOptions}
      error={error}
    />
  );
});

const MiseField = memo(function MiseField({
  lineKey,
  mise,
  actions,
}: {
  lineKey: number;
  mise: string | null;
  actions: LineActions;
}) {
  return (
    <TextField
      label={r.mise}
      value={mise ?? ''}
      onChange={(e) => actions.change(lineKey, { miseEnPlace: e.target.value })}
    />
  );
});

const LineControls = memo(function LineControls({
  lineKey,
  index,
  last,
  marked,
  actions,
}: {
  lineKey: number;
  index: number;
  last: boolean;
  marked: boolean;
  actions: LineActions;
}) {
  return (
    <div className="flex items-center justify-end gap-1">
      {marked ? (
        <span className="mr-auto inline-flex items-center gap-1 text-sm text-accent-ink">
          <PencilLine aria-hidden className="size-4" />
          {r.manual}
        </span>
      ) : null}
      <Button
        variant="ghost"
        aria-label={r.up(index + 1)}
        disabled={index === 0}
        onClick={() => actions.move(index, -1)}
      >
        <ArrowUp aria-hidden className="size-4" />
      </Button>
      <Button
        variant="ghost"
        aria-label={r.down(index + 1)}
        disabled={last}
        onClick={() => actions.move(index, 1)}
      >
        <ArrowDown aria-hidden className="size-4" />
      </Button>
      <Button
        variant="ghost"
        aria-label={r.remove(index + 1)}
        onClick={() => actions.remove(lineKey)}
      >
        <Trash2 aria-hidden className="size-4" />
      </Button>
    </div>
  );
});

function SaveStatus({
  state,
  problem,
  onRetry,
}: {
  state: SaveState;
  problem: string | undefined;
  onRetry: () => void;
}) {
  const text =
    state === 'saved'
      ? r.save.saved
      : state === 'saving'
        ? r.save.saving
        : state === 'waiting'
          ? r.save.waiting
          : state === 'offline'
            ? r.save.offline
            : `${r.save.failed} ${problem ?? ''}`;
  return (
    <div
      role="status"
      className="sticky top-2 z-10 flex min-h-11 items-center justify-between gap-3 rounded-md border border-border bg-surface-raised px-4 py-2 text-sm font-medium shadow-raised"
    >
      <span className={state === 'failed' || state === 'offline' ? 'text-danger' : undefined}>
        {text}
      </span>
      {state === 'failed' ? (
        <Button variant="ghost" onClick={onRetry}>
          {r.save.retry}
        </Button>
      ) : null}
    </div>
  );
}

/** What a professor, the principal, or the student after submitting sees. */
function ReadOnly({ record, units }: { record: RecordData; units: Unit[] }) {
  const unitCode = (id: string | null) => units.find((u) => u.id === id)?.code ?? '';
  return (
    <div className="flex flex-col gap-5">
      <p className="text-text-muted">{record.status === 'draft' ? r.readOnly : r.submitted}</p>
      {record.submittedAt && record.signoffName ? (
        <Card className="flex flex-wrap items-center gap-3 p-5">
          <span className="font-semibold">
            {r.submit.done(record.signoffName, dateTime(record.submittedAt))}
          </span>
          {record.isLate ? <Badge tone="warning">{r.submit.late}</Badge> : null}
        </Card>
      ) : null}
      <Card className="grid grid-cols-2 gap-3 p-5 text-sm">
        <span>
          {r.date}: {record.recordOn}
        </span>
        <span>
          {r.pax}: {record.pax}
        </span>
        <span>
          {r.time}: {record.cookingTimeMin ?? '–'}
        </span>
        <span>
          {r.temperature}: {record.temperatureC ?? '–'}
        </span>
      </Card>
      <Card className="px-4">
        <ul>
          {record.lines.map((l) => (
            <IngredientLine
              key={l.id}
              name={l.ingredientName}
              quantity={l.quantity === null ? '' : formatQuantity(l.quantity)}
              unit={unitCode(l.unitId)}
              prep={l.miseEnPlace ?? undefined}
              manual={l.isManual && l.baseQuantity !== null}
              manualLabel={r.manual}
            />
          ))}
        </ul>
      </Card>
      {record.photos.length > 0 ? (
        <Card className="p-5">
          <h2 className="mb-3 font-display text-lg font-semibold">{r.photos.title}</h2>
          <PhotoGrid
            photos={record.photos.map((p, i) => ({
              id: p.id,
              name: r.photos.name(i + 1),
              src: `/api/media/${p.id}`,
              ...(p.credit ? { credit: p.credit } : {}),
            }))}
            max={record.photos.length}
            addLabel=""
            countLabel={r.photos.count(record.photos.length)}
          />
        </Card>
      ) : null}
      {record.method ? (
        <Card className="whitespace-pre-wrap p-5">
          <h2 className="mb-2 font-display text-lg font-semibold">{r.method}</h2>
          {record.method}
        </Card>
      ) : null}
    </div>
  );
}

/** The dish's photos: taken with the camera, prepared on the phone, uploaded one at a time. */
function Photos({ recordId, initial }: { recordId: string; initial: Photo[] }) {
  const [photos, setPhotos] = useState(initial);
  const [credit, setCredit] = useState('');
  const action = useAction();
  const picker = useRef<HTMLInputElement>(null);
  const add = (file: File) =>
    void action.run(async () => {
      const photo = await uploadPhoto(recordId, file, credit);
      setPhotos((all) => [...all, photo]);
      setCredit('');
    });
  const remove = (id: string) =>
    void action.run(async () => {
      await apiJson(`/api/media/${id}/remove`, 'POST');
      setPhotos((all) => all.filter((p) => p.id !== id));
    });
  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{r.photos.title}</h2>
      <TextField
        label={r.photos.credit}
        description={r.photos.creditHint}
        value={credit}
        maxLength={200}
        onChange={(e) => setCredit(e.target.value)}
      />
      <PhotoGrid
        photos={photos.map((p, i) => ({
          id: p.id,
          name: r.photos.name(i + 1),
          src: `/api/media/${p.id}`,
          ...(p.credit ? { credit: p.credit } : {}),
        }))}
        max={MAX_PHOTOS}
        addLabel={action.busy ? r.photos.adding : r.photos.add}
        countLabel={r.photos.count(photos.length)}
        onAdd={() => picker.current?.click()}
        onRemove={remove}
        removeLabel={r.photos.remove}
        busy={action.busy}
      />
      <input
        ref={picker}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label={r.photos.add}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) add(file);
        }}
      />
      <Problem>{action.error}</Problem>
    </Card>
  );
}
