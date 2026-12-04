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
  /** The name as last saved: sent while the field is being retyped. */
  savedName?: string;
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

const SAVE_AFTER_MS = 800;
const numberOrNull = (text: string) => (text.trim() === '' ? null : Number(text));

export default function RecordScreen({ data, me, id }: { data: Bootstrap; me: Me; id: string }) {
  const record = useQuery({
    queryKey: ['record', id],
    queryFn: () => apiJson<RecordData>(`/api/records/${id}`),
    // The editor owns the record once open: a background refetch would overwrite typing.
    staleTime: Infinity,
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
  const nextKey = useRef(record.lines.length);
  const latest = useRef(lines);
  latest.current = lines;
  const dirtyHeader = useRef<Partial<Header>>({});
  const dirtyLines = useRef(false);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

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

  async function flush(): Promise<void> {
    if (saving.current) return; // the save under way runs flush again when it ends
    const patch = dirtyHeader.current;
    const sendLines = dirtyLines.current;
    if (Object.keys(patch).length === 0 && !sendLines) return setState('saved');
    if (!navigator.onLine) return setState('offline');
    saving.current = true;
    dirtyHeader.current = {};
    dirtyLines.current = false;
    setState('saving');
    setProblem(undefined);
    try {
      if (Object.keys(patch).length > 0) await apiJson(`/api/records/${record.id}`, 'PATCH', patch);
      if (sendLines) {
        const sent = latest.current.filter((l) => l.ingredientName.trim() || l.savedName);
        const saved = await apiJson<RecordData>(`/api/records/${record.id}/lines`, 'PUT', {
          lines: sent.map((l) => ({
            ...(l.id ? { id: l.id } : {}),
            ingredientId: l.ingredientId,
            ingredientName: l.ingredientName.trim() || l.savedName,
            quantity: l.quantity,
            unitId: l.unitId,
            miseEnPlace: l.miseEnPlace?.trim() ? l.miseEnPlace.trim() : null,
          })),
        });
        // New lines learn their ids; a typed name learns whether it matched the catalogue.
        setLines((all) =>
          all.map((l) => {
            const i = sent.findIndex((x) => x.key === l.key);
            const server = saved.lines[i];
            if (i < 0 || !server) return l;
            const untouched = l.ingredientName === sent[i]?.ingredientName;
            return {
              ...l,
              id: server.id,
              savedName: server.ingredientName,
              baseQuantity: server.baseQuantity,
              ...(untouched
                ? {
                    ingredientId: server.ingredientId,
                    ingredientName: server.ingredientName,
                    request: server.request,
                  }
                : {}),
            };
          }),
        );
      }
      saving.current = false;
      if (Object.keys(dirtyHeader.current).length > 0 || dirtyLines.current) await flush();
      else setState('saved');
    } catch (error) {
      saving.current = false;
      // The changes not saved go back, under anything typed since.
      dirtyHeader.current = { ...patch, ...dirtyHeader.current };
      dirtyLines.current ||= sendLines;
      setProblem(error instanceof ApiError && error.status < 500 ? error.message : undefined);
      setState(navigator.onLine ? 'failed' : 'offline');
    }
  }

  const schedule = () => {
    setState('waiting');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
  };
  // Back online: save what waited. Leaving with changes not saved: the browser asks first.
  useEffect(() => {
    const online = () => void flush();
    const leaving = (event: BeforeUnloadEvent) => {
      if (Object.keys(dirtyHeader.current).length > 0 || dirtyLines.current || saving.current)
        event.preventDefault();
    };
    window.addEventListener('online', online);
    window.addEventListener('beforeunload', leaving);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('beforeunload', leaving);
      clearTimeout(timer.current);
    };
    // flush reads refs only, so the first one is as good as any.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setField = <K extends keyof Header>(key: K, value: Header[K]) => {
    setHeader((h) => ({ ...h, [key]: value }));
    dirtyHeader.current = { ...dirtyHeader.current, [key]: value };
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
      <SaveStatus state={state} problem={problem} onRetry={() => void flush()} />
      <Card className="flex flex-col gap-4 p-5">
        <h2 className="font-display text-lg font-semibold">{r.header}</h2>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={r.date}
            type="date"
            value={header.recordOn}
            onChange={(e) => e.target.value && setField('recordOn', e.target.value)}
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
            value={header.cookingTimeMin ?? ''}
            onChange={(e) => setField('cookingTimeMin', numberOrNull(e.target.value))}
          />
          <TextField
            label={r.temperature}
            type="number"
            inputMode="numeric"
            value={header.temperatureC ?? ''}
            onChange={(e) => setField('temperatureC', numberOrNull(e.target.value))}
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
            />
          ))}
        </ol>
        <Button variant="secondary" onClick={addLine}>
          <Plus aria-hidden className="size-4" />
          {r.add}
        </Button>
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
            value={header.yieldPortions ?? ''}
            onChange={(e) => setField('yieldPortions', numberOrNull(e.target.value))}
          />
          <TextField
            label={r.portion}
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={header.portionSize ?? ''}
            onChange={(e) => setField('portionSize', numberOrNull(e.target.value))}
          />
          <SelectField
            label={r.portionUnit}
            value={header.portionUnitId ?? ''}
            onChange={(e) => setField('portionUnitId', e.target.value || null)}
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
}

const LineRow = memo(function LineRow({
  line: l,
  index: i,
  last,
  unitOptions,
  actions,
}: {
  line: Line;
  index: number;
  last: boolean;
  unitOptions: { value: string; label: string }[];
  actions: LineActions;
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
        description={l.ingredientId ? undefined : r.ingredientHint}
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
        />
        <SelectField
          label={r.unit}
          value={l.unitId ?? ''}
          onChange={(e) => actions.change(l.key, { unitId: e.target.value || null })}
          options={unitOptions}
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
