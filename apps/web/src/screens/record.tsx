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
  SelectField,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, Minus, PencilLine, Plus, Trash2 } from 'lucide-react';
import { memo, startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiJson, type Bootstrap, type Me } from '../api.ts';
import { r } from '../messages-records.ts';
import { t } from '../messages.ts';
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
    body = <Editor record={record.data} units={units.data} ingredients={ingredients.data} />;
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
}: {
  record: RecordData;
  units: Unit[];
  ingredients: Ingredient[];
}) {
  useWakeLock();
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
          // New lines learn their ids; a name left alone learns whether it matched the catalogue.
          setLines((all) =>
            all.map((l) => {
              const i = sent.findIndex((x) => x.key === l.key);
              const server = saved.lines[i];
              const sentName = sent[i]?.ingredientName ?? '';
              if (i < 0 || !server) return l;
              const untouched = sentName.trim() !== '' && l.ingredientName === sentName;
              return {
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
                      requestIt: false,
                    }
                  : {}),
              };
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
  useBlocker({
    shouldBlockFn: async () => {
      if (!unsaved()) return false;
      await flush();
      return unsaved() && !window.confirm(r.save.leave);
    },
    enableBeforeUnload: unsaved,
  });

  const setField = <K extends keyof Header>(key: K, value: Header[K]) => {
    const next = { ...header, [key]: value };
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
    schedule();
  };
  const setPax = (pax: number) => {
    if (!Number.isInteger(pax) || pax < 1 || pax > 500) return;
    setField('pax', pax);
    // The server rescales the same way; doing it here shows it straight after. As a transition,
    // so the tap paints at once even when sixty lines change.
    startTransition(() =>
      setLines((all) =>
        all.map((l) =>
          !l.isManual && l.baseQuantity !== null
            ? { ...l, quantity: scaleQuantity(l.baseQuantity, record.basePax, pax) }
            : l,
        ),
      ),
    );
  };
  const changeLines = (update: (all: Line[]) => Line[]) => {
    setLines(update);
    dirtyLines.current = true;
    schedule();
  };
  // Stable across renders, so a line row re-renders only when its own line changes.
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;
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
                  request: match ? null : l.request,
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
      <SaveStatus
        state={heldBack && state === 'saved' ? 'failed' : state}
        problem={heldBack && state === 'saved' ? r.save.held : problem}
        onRetry={() => void flush()}
      />
      <Card className="flex flex-col gap-4 p-5">
        <h2 className="font-display text-lg font-semibold">{r.header}</h2>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={r.date}
            type="date"
            value={header.recordOn}
            onChange={(e) => e.target.value && setField('recordOn', e.target.value)}
            error={fieldErrors.recordOn}
          />
          <div className="flex flex-col gap-1.5">
            <div className="flex items-end gap-1">
              <Button
                variant="secondary"
                aria-label={r.fewer}
                onClick={() => setPax(header.pax - 1)}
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
                onChange={(e) => setPax(Number(e.target.value))}
              />
              <Button
                variant="secondary"
                aria-label={r.more}
                onClick={() => setPax(header.pax + 1)}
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
            onChange={(e) => setField('cookingTimeMin', numberOrNull(e.target.value))}
            error={fieldErrors.cookingTimeMin}
          />
          <TextField
            label={r.temperature}
            type="number"
            inputMode="numeric"
            min={-40}
            max={400}
            step={1}
            value={header.temperatureC ?? ''}
            onChange={(e) => setField('temperatureC', numberOrNull(e.target.value))}
            error={fieldErrors.temperatureC}
          />
        </div>
        <p className="text-sm text-text-muted">{r.paxHint(record.basePax)}</p>
      </Card>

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

      <Card className="flex flex-col gap-4 p-5">
        <TextAreaField
          label={r.method}
          description={r.methodHint}
          value={header.method}
          maxLength={20_000}
          onChange={(e) => setField('method', e.target.value)}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={r.yield}
            type="number"
            inputMode="numeric"
            min={0}
            max={5000}
            step={1}
            value={header.yieldPortions ?? ''}
            onChange={(e) => setField('yieldPortions', numberOrNull(e.target.value))}
            error={fieldErrors.yieldPortions}
          />
          <TextField
            label={r.portion}
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={header.portionSize ?? ''}
            onChange={(e) => setField('portionSize', numberOrNull(e.target.value))}
            error={fieldErrors.portionSize}
          />
          <SelectField
            label={r.portionUnit}
            value={header.portionUnitId ?? ''}
            onChange={(e) => setField('portionUnitId', e.target.value || null)}
            error={fieldErrors.portionUnitId}
            options={[
              { value: '', label: r.none },
              ...units.map((u) => ({ value: u.id, label: u.code })),
            ]}
          />
        </div>
        <TextAreaField
          label={r.notes}
          value={header.notes}
          maxLength={4000}
          onChange={(e) => setField('notes', e.target.value)}
        />
      </Card>
    </div>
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
  return (
    // Rows off screen skip layout and paint: sixty of them on a slow phone.
    <li className="flex flex-col gap-2 rounded-md border border-border p-3 [contain-intrinsic-size:auto_15rem] [content-visibility:auto]">
      <TextField
        label={r.ingredient(i + 1)}
        list="ingredient-names"
        autoComplete="off"
        value={l.ingredientName}
        onChange={(e) => actions.rename(l.key, e.target.value)}
        onBlur={() => {
          if (!l.ingredientId && !l.request && l.ingredientName.trim()) actions.ask(l.key);
        }}
        description={l.ingredientId ? undefined : r.ingredientHint}
        error={errors?.ingredientName}
      />
      {l.request && !l.ingredientId ? (
        <Badge tone={l.request.status === 'rejected' ? 'danger' : 'warning'}>
          {l.request.status === 'rejected' ? r.rejected : r.requested}
        </Badge>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <TextField
          label={r.quantity}
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={l.quantity ?? ''}
          onChange={(e) =>
            actions.change(l.key, { quantity: numberOrNull(e.target.value), isManual: true })
          }
          error={errors?.quantity}
        />
        <SelectField
          label={r.unit}
          value={l.unitId ?? ''}
          onChange={(e) => actions.change(l.key, { unitId: e.target.value || null })}
          options={unitOptions}
          error={errors?.unitId}
        />
      </div>
      <TextField
        label={r.mise}
        value={l.miseEnPlace ?? ''}
        onChange={(e) => actions.change(l.key, { miseEnPlace: e.target.value })}
      />
      <div className="flex items-center justify-end gap-1">
        {l.isManual && l.baseQuantity !== null ? (
          <span className="mr-auto inline-flex items-center gap-1 text-sm text-accent-ink">
            <PencilLine aria-hidden className="size-4" />
            {r.manual}
          </span>
        ) : null}
        <Button
          variant="ghost"
          aria-label={r.up(i + 1)}
          disabled={i === 0}
          onClick={() => actions.move(i, -1)}
        >
          <ArrowUp aria-hidden className="size-4" />
        </Button>
        <Button
          variant="ghost"
          aria-label={r.down(i + 1)}
          disabled={last}
          onClick={() => actions.move(i, 1)}
        >
          <ArrowDown aria-hidden className="size-4" />
        </Button>
        <Button variant="ghost" aria-label={r.remove(i + 1)} onClick={() => actions.remove(l.key)}>
          <Trash2 aria-hidden className="size-4" />
        </Button>
      </div>
    </li>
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
      {record.method ? (
        <Card className="whitespace-pre-wrap p-5">
          <h2 className="mb-2 font-display text-lg font-semibold">{r.method}</h2>
          {record.method}
        </Card>
      ) : null}
    </div>
  );
}
