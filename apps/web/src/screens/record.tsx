// The record editor (J4): one student's sheet for one dish. The header and ingredient lines start
// from the catalogue; every change saves itself within two seconds, and the screen says whether
// it reached the server. The screen stays awake while it is open. Loaded when opened.
import {
  formatQuantity,
  formatRupees,
  lineCost,
  normalizeName,
  scaleQuantity,
  uuidv7,
} from '@praxis/shared';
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
  PickerField,
  SelectField,
  Sheet,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker, useNavigate } from '@tanstack/react-router';
import { Minus, Plus, Send, Sparkles, SpellCheck } from 'lucide-react';
import { memo, startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { m } from '../messages-marking.ts';
import { sh } from '../messages-sharing.ts';
import { r } from '../messages-records.ts';
import { t } from '../messages.ts';
import { remove as removeStored, onChange, write } from '../offline/store.ts';
import {
  dismissRefused,
  isNetworkError,
  keep,
  offlineFirst,
  oneAtATime,
  pendingFor,
  pendingPhotos,
  savePending,
  sendPhotos,
  sentBefore,
  setActive,
  syncAll,
  type Pending,
  type PendingPhoto,
} from '../offline/sync.ts';
import { check, type Suggestion } from '../grammar.ts';
import { photoForUpload, type Photo } from '../photo.ts';
import { wordDiff } from '../word-diff.ts';
import { ShowcaseCard, ShowcaseStrip } from '../showcase.tsx';
import { BackLink } from '../back-link.tsx';
import { Shell } from '../shell.tsx';
import {
  fromServer,
  linesFrom,
  mergeAnswer,
  missingForSubmit,
  type Line,
  type ServerLine,
} from './record-lines.ts';
import {
  amountOf,
  costLine,
  CostSummary,
  costItems,
  IngredientTable,
  type SaveState,
  type TableActions,
} from './record-table.tsx';
import { dateLabel } from '../dates.ts';

export interface RecordData {
  /** food_production, or activity (ADR-0028); absent from a copy saved before it existed. */
  kind?: string;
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
  /** The college's standard method as it was when the sheet was made (Phase 15c). */
  referenceMethod?: string;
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
  methodVersion: number;
  notesVersion: number;
  conflicts?: ('method' | 'notes')[];
  /** The professor's review (J7); for the student only once signed off, and only what they may see. */
  review: Review | null;
  returnNote: string | null;
  returnedAt: string | null;
}
export interface Review {
  status: 'draft' | 'signed_off';
  rating?: number | null;
  marksAwarded?: number | null;
  marksMax?: number | null;
  feedback: string;
  signedOffAt: string | null;
  signoffName: string | null;
  version: number;
}
export interface Unit {
  id: string;
  code: string;
  name: string;
  dimension: string;
  /** To the dimension's base unit (g, ml or piece). */
  toBaseFactor: number;
}
interface Ingredient {
  id: string;
  name: string;
  aliases: string[];
  defaultUnitId: string;
  /** The college's current rate (Phase 15b), or null. */
  rate: { pricePaise: number; quantity: number; unitId: string } | null;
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
type FieldErrors = Partial<Record<keyof Header, string>>;

const SAVE_AFTER_MS = 800;
const SAVE_WITHIN_MS = 1500;
/** On the device: this long after the last change, and within SAVE_WITHIN_MS of the first. */
const KEEP_AFTER_MS = 250;
const LEAVE_WAIT_MS = 4000;
// The most a college can allow per dish; the server holds each college to its own limit.
const MAX_PHOTOS = 10;
const MAX_LINES = 200;
// The most "Improve my method" takes (ADR-0007).
const AI_MAX_CHARS = 4000;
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

const HEADER_FIELDS = [
  'recordOn',
  'pax',
  'cookingTimeMin',
  'temperatureC',
  'yieldPortions',
  'portionSize',
  'portionUnitId',
  'method',
  'notes',
] as const;

/** The header changes waiting on the device, as the editor holds them. */
function headerFrom(patch: Record<string, unknown> | undefined): Partial<Header> {
  const out: Partial<Header> = {};
  if (!patch) return out;
  for (const key of HEADER_FIELDS) if (key in patch) Object.assign(out, { [key]: patch[key] });
  return out;
}

/** A number from an object the device kept, or a fallback. */
function numberOr(value: unknown, key: string, fallback: number): number {
  const found: unknown = value && typeof value === 'object' ? Reflect.get(value, key) : undefined;
  return typeof found === 'number' ? found : fallback;
}

/**
 * Where the editor starts: the server's lines, or the table waiting on the device with any line
 * added on another device since put after it. Known: every line this copy has shown (rule 5).
 */
function startLines(record: RecordData, pending: Pending | null) {
  if (!pending?.lines)
    return {
      lines: record.lines.map(fromServer),
      known: new Set(record.lines.map((l) => l.id)),
      waiting: false,
    };
  const restored = linesFrom(pending.lines.lines, record.lines);
  const known = new Set([...pending.lines.knownIds, ...restored.map((l) => l.id)]);
  const added = record.lines.filter((l) => !known.has(l.id));
  for (const l of added) known.add(l.id);
  return {
    lines: [...restored, ...added.map((l, i) => fromServer(l, restored.length + i))],
    known,
    waiting: true,
  };
}

/** A field of an object the device kept. */
const keptField = (raw: unknown, name: string): unknown =>
  raw && typeof raw === 'object' ? Reflect.get(raw, name) : undefined;

const HEADER_LABELS: Partial<Record<string, string>> = {
  recordOn: r.date,
  pax: r.pax,
  cookingTimeMin: r.time,
  temperatureC: r.temperature,
  yieldPortions: r.yield,
  portionSize: r.portion,
};

/** Changes the server could not apply because the record was submitted: kept to read (rule 7). */
function NotApplied({
  refused,
  units,
  onDismiss,
}: {
  refused: NonNullable<Pending['refused']>;
  units: Unit[];
  onDismiss: () => void;
}) {
  const patch = refused.patch ?? {};
  const text = (key: string) => {
    const value = patch[key];
    return typeof value === 'string' ? value : '';
  };
  const values = Object.entries(HEADER_LABELS).flatMap(([key, label]) => {
    const value = patch[key];
    return typeof value === 'string' || typeof value === 'number' ? [`${label}: ${value}`] : [];
  });
  const lines = (refused.lines ?? []).map((raw) => {
    const name = keptField(raw, 'ingredientName');
    const quantity = keptField(raw, 'quantity');
    const unit = units.find((u) => u.id === keptField(raw, 'unitId'))?.code;
    return [
      typeof name === 'string' ? name : '',
      typeof quantity === 'number' ? quantity : '',
      unit,
    ]
      .filter(Boolean)
      .join(' ');
  });
  return (
    <Card className="mb-5 flex flex-col gap-3 border-warning p-5">
      <h2 className="font-display text-lg font-semibold">{r.refused.title}</h2>
      <p className="text-sm text-text-muted">
        {refused.removed ? r.refused.removedLead : r.refused.lead}
      </p>
      {values.length > 0 ? <p className="text-sm">{values.join(' · ')}</p> : null}
      {lines.length > 0 ? (
        <div className="text-sm">
          <strong>{r.lines}: </strong>
          <ul className="list-disc pl-5">
            {lines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {text('method') ? (
        <p className="whitespace-pre-wrap text-sm">
          <strong>{r.method}: </strong>
          {text('method')}
        </p>
      ) : null}
      {text('notes') ? (
        <p className="whitespace-pre-wrap text-sm">
          <strong>{r.notes}: </strong>
          {text('notes')}
        </p>
      ) : null}
      <Button variant="secondary" onClick={onDismiss}>
        {r.refused.dismiss}
      </Button>
    </Card>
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
  const navigate = useNavigate();
  const record = useQuery({
    ...offlineFirst<RecordData>(['record', id], `/api/records/${id}`),
    // The editor owns the record while it is open: a background refetch would overwrite typing.
    // Dropped when it closes, so opening it again loads what was saved.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const units = useQuery({
    ...offlineFirst<Unit[]>(['catalogue', 'units'], '/api/catalogue/units'),
    staleTime: 600_000,
  });
  const ingredients = useQuery({
    ...offlineFirst<Ingredient[]>(
      ['catalogue', 'ingredients', '', false],
      '/api/catalogue/ingredients',
    ),
    staleTime: 60_000,
  });
  // Changes made on this device and not sent yet (ADR-0004).
  const pending = useQuery({
    queryKey: ['pending', id],
    queryFn: async () => (await pendingFor(id).catch(() => undefined)) ?? null,
    networkMode: 'always',
    staleTime: Infinity,
    gcTime: 0,
  });
  // A submit turned down for a sheet that can no longer change (submitted elsewhere): nothing is
  // left to fix here, so it stops being "not submitted" (audit A20). The editor clears its own.
  const leftOver = record.data?.canEdit === false && pending.data?.problem ? pending.data : null;
  useEffect(() => {
    if (leftOver) void savePending({ ...leftOver, problem: undefined }).catch(() => undefined);
  }, [leftOver]);
  let body;
  if (
    (record.error instanceof ApiError && record.error.status === 404) ||
    pending.data?.refused?.removed
  ) {
    body = <EmptyState title={r.notFound} />;
  } else if (record.error || units.error || ingredients.error) {
    body = (
      <ErrorState
        title={navigator.onLine ? r.unreachable : t.app.offlineAction}
        onRetry={() => void Promise.all([record.refetch(), units.refetch(), ingredients.refetch()])}
        retryLabel={t.app.retry}
      />
    );
  } else if (!record.data || !units.data || !ingredients.data || pending.isPending) {
    body = <LoadingList rows={5} label={r.loading} />;
  } else if (record.data.canEdit) {
    body = (
      <Editor
        record={record.data}
        units={units.data}
        ingredients={ingredients.data}
        studentName={me.name}
        pending={pending.data ?? null}
      />
    );
  } else {
    body = <ReadOnly record={record.data} units={units.data} />;
  }
  return (
    <Shell data={data} me={me} active="home">
      <BackLink
        to="/"
        label={t.nav.backTo(can(me, 'records.write') ? t.nav.today : t.nav.dashboard)}
      />
      <PageHeader
        eyebrow={record.data ? r.sheet(record.data.sheetNo) : undefined}
        title={record.data?.dishName ?? r.loading}
        action={
          // J9: the student's own submitted work; the share screen says if it cannot go yet.
          record.data && record.data.status !== 'draft' && can(me, 'records.share') ? (
            <Button
              variant="secondary"
              onClick={() => void navigate({ to: `/records/${id}/share` })}
            >
              {sh.open}
            </Button>
          ) : undefined
        }
      />
      {pending.data?.refused ? (
        <NotApplied
          refused={pending.data.refused}
          units={units.data ?? []}
          onDismiss={() =>
            void pendingFor(id)
              .then((entry) => entry && dismissRefused(entry))
              .then(() => pending.refetch())
          }
        />
      ) : null}
      {body}
      {record.data &&
      !record.data.canEdit &&
      record.data.status === 'reviewed' &&
      can(me, 'showcase.pick') ? (
        <div className="mt-5 max-w-xl">
          <ShowcaseCard recordId={id} />
        </div>
      ) : null}
      {record.data &&
      !record.data.canEdit &&
      (can(me, 'records.review') || can(me, 'academic.manage')) ? (
        <TakeDownCard recordId={id} photos={record.data.photos} />
      ) : null}
    </Shell>
  );
}

/** Staff take a dish photo down, with the reason the student reads (audit A35). */
function TakeDownCard({ recordId, photos }: { recordId: string; photos: Photo[] }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [photoId, setPhotoId] = useState('');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string>();
  if (photos.length === 0 && !notice) return null;
  const chosen = photos.some((p) => p.id === photoId) ? photoId : (photos[0]?.id ?? '');
  return (
    <Card className="mt-5 flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{r.takeDown.title}</h2>
      <p className="text-sm text-text-muted">{r.takeDown.lead}</p>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {photos.length > 0 ? (
        <>
          <SelectField
            label={r.takeDown.photo}
            value={chosen}
            onChange={(e) => setPhotoId(e.target.value)}
            options={photos.map((p, i) => ({ value: p.id, label: r.photos.name(i + 1) }))}
          />
          <TextAreaField
            mono={false}
            label={r.takeDown.reason}
            description={r.takeDown.reasonHint}
            value={reason}
            rows={2}
            maxLength={500}
            error={action.issues.reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            variant="danger"
            loading={action.busy}
            disabled={reason.trim().length < 3}
            onClick={() =>
              void action.run(async () => {
                await apiJson(`/api/media/${chosen}/take-down`, 'POST', { reason: reason.trim() });
                setReason('');
                setNotice(r.takeDown.done);
                await queryClient.invalidateQueries({ queryKey: ['record', recordId] });
              })
            }
          >
            {r.takeDown.button}
          </Button>
        </>
      ) : null}
    </Card>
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
  pending,
}: {
  record: RecordData;
  units: Unit[];
  ingredients: Ingredient[];
  studentName: string;
  /** Changes made on this device and not sent yet: the editor starts from them. */
  pending: Pending | null;
}) {
  useWakeLock();
  const waitingPatch = headerFrom(pending?.patch);
  const [start] = useState(() => startLines(record, pending));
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
    ...waitingPatch,
  }));
  const [lines, setLines] = useState<Line[]>(start.lines);
  // A pax change not on the server yet: the rows that follow the pax are not saved either.
  const [paxWaiting, setPaxWaiting] = useState(waitingPatch.pax !== undefined);
  const [state, setState] = useState<SaveState>('saved');
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string | undefined>(pending?.problem);
  // What cannot be saved yet, against its field: the header's by name, each line's by its key.
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [lineErrors, setLineErrors] = useState<Record<number, Record<string, string>>>({});
  const nextKey = useRef(start.lines.length);
  const latest = useRef(lines);
  latest.current = lines;
  const dirtyHeader = useRef<Partial<Header>>(waitingPatch);
  const dirtyLines = useRef(start.waiting);
  // The lines this copy has shown (only those can it remove), the text versions it started from,
  // and hashes of text sent in a try that got no answer: sent with each save so the server can
  // merge two devices without taking this one's own earlier text for another's (rules 4 and 5).
  const known = useRef(start.known);
  const textVersions = useRef({
    method: numberOr(pending?.patch?.baseVersions, 'method', record.methodVersion),
    notes: numberOr(pending?.patch?.baseVersions, 'notes', record.notesVersion),
  });
  const unanswered = useRef<unknown>(pending?.patch?.sentBefore);
  // A submit asked for without network: sent once everything else is.
  const submitQueued = useRef(pending?.submit === true);
  // The sheet a submit was asked on: when it was last returned. A return since refuses it (audit A21).
  const submitFrom = useRef<string | null | undefined>(
    pending?.submit ? pending.returnedAt : undefined,
  );
  // What a save under way is sending: kept on the device until the server has it.
  const inFlight = useRef<{ patch?: Record<string, unknown>; lines?: Pending['lines'] }>({});
  // Set while a change is not yet written to the device, with when the first such change came.
  const persistTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const unkeptSince = useRef<number | null>(null);
  /** The newest write to the device, and whether it worked (a full one refuses it). */
  const persisted = useRef<Promise<boolean>>(Promise.resolve(true));
  const running = useRef<Promise<boolean> | null>(null);
  const firstChange = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A value held back because it cannot be saved is unsaved too.
  const heldBack = Object.keys(fieldErrors).length > 0 || Object.keys(lineErrors).length > 0;
  const heldBackNow = useRef(heldBack);
  heldBackNow.current = heldBack;
  // "Saved" leaves out a value held back: the screen says that instead. On this phone every line is
  // kept as typed, so only the sheet's own fields can be held back there.
  const leavesOut =
    (state === 'saved' && heldBack) || (state === 'offline' && Object.keys(fieldErrors).length > 0);
  // The ingredient editor is open with changes not saved yet: they live only in it.
  const editorDirty = useRef(false);
  const onEditorDirty = useMemo(
    () => (dirty: boolean) => {
      editorDirty.current = dirty;
    },
    [],
  );
  const unsaved = () =>
    editorDirty.current ||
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

  /** The ingredient table as the server takes it: lines in order, and the lines this copy knew. */
  function linesBody(snapshot: Line[]): NonNullable<Pending['lines']> {
    const sent = snapshot.filter((l) => l.ingredientName.trim() || l.savedName);
    return {
      knownIds: [...known.current],
      lines: sent.map((l) => {
        const named = l.ingredientName.trim() !== '';
        return {
          id: l.id,
          // A name being retyped is sent as last saved, with the item it had.
          ingredientId: named ? l.ingredientId : (l.savedIngredientId ?? null),
          ingredientName: named ? l.ingredientName : l.savedName,
          quantity: l.quantity,
          unitId: l.unitId,
          miseEnPlace: l.miseEnPlace?.trim() ? l.miseEnPlace.trim() : null,
          isManual: l.isManual,
          requestIt: l.requestIt === true,
          followPax: l.followPax === true,
          rate: l.rate,
          unpriced: l.unpriced,
          ...(l.version === undefined ? {} : { version: l.version }),
          edited: l.edited !== false,
        };
      }),
    };
  }

  /** The header patch with the text versions it starts from. */
  function patchBody(patch: Partial<Header>): Record<string, unknown> {
    const baseVersions = {
      ...('method' in patch ? { method: textVersions.current.method } : {}),
      ...('notes' in patch ? { notes: textVersions.current.notes } : {}),
    };
    if (Object.keys(baseVersions).length === 0) return { ...patch };
    return {
      ...patch,
      baseVersions,
      ...(unanswered.current ? { sentBefore: unanswered.current } : {}),
    };
  }

  const refusedNow = useRef(pending?.refused);
  refusedNow.current = pending?.refused;
  /** Keeps every change not yet on the server on the device, so nothing is lost offline. */
  function persistNow() {
    clearTimeout(persistTimer.current);
    persistTimer.current = undefined;
    unkeptSince.current = null;
    const dirty = dirtyHeader.current;
    const patch =
      Object.keys(dirty).length > 0 || inFlight.current.patch
        ? { ...inFlight.current.patch, ...patchBody(dirty) }
        : undefined;
    const table = dirtyLines.current ? linesBody(latest.current) : inFlight.current.lines;
    const writing = savePending({
      recordId: record.id,
      // What was refused stays until the student has read it, whatever opens meanwhile.
      ...(refusedNow.current ? { refused: refusedNow.current } : {}),
      ...(patch ? { patch } : {}),
      ...(table ? { lines: table } : {}),
      ...(submitQueued.current
        ? {
            submit: true,
            ...(submitFrom.current === undefined ? {} : { returnedAt: submitFrom.current }),
          }
        : {}),
    }).then(
      () => true,
      () => false,
    );
    persisted.current = writing;
    void sayKept(writing);
  }
  /** Offline: says the work is on this phone once its newest change is (found 10 Dec 2026). */
  async function sayKept(writing: Promise<boolean>) {
    const kept = await writing;
    const newest = persistTimer.current === undefined && persisted.current === writing;
    if (!navigator.onLine && newest) setState(kept ? 'offline' : 'failed');
  }
  const persist = () => {
    clearTimeout(persistTimer.current);
    const now = Date.now();
    unkeptSince.current ??= now;
    const wait = Math.min(KEEP_AFTER_MS, SAVE_WITHIN_MS - (now - unkeptSince.current));
    persistTimer.current = setTimeout(persistNow, Math.max(0, wait));
  };

  /**
   * One save: the header patch and the ingredient table, each on its own, as they are now. The
   * only sender for this record while it runs; what is left waits on the device before it ends.
   */
  const saveOnce = () => oneAtATime(record.id, saveNow);
  async function saveNow(): Promise<boolean> {
    const patch = dirtyHeader.current;
    const sendLines = dirtyLines.current;
    // Taken together, so the lines sent belong to the pax sent.
    const snapshot = latest.current;
    inFlight.current = {
      ...(Object.keys(patch).length > 0 ? { patch: patchBody(patch) } : {}),
      ...(sendLines ? { lines: linesBody(snapshot) } : {}),
    };
    dirtyHeader.current = {};
    dirtyLines.current = false;
    firstChange.current = null;
    setState('saving');
    setProblem(undefined);
    let ok = true;
    if (Object.keys(patch).length > 0) {
      const body = patchBody(patch);
      try {
        const saved = await apiJson<RecordData>(`/api/records/${record.id}`, 'PATCH', body);
        void keep(`/api/records/${record.id}`, saved);
        textVersions.current = { method: saved.methodVersion, notes: saved.notesVersion };
        unanswered.current = undefined;
        if (saved.conflicts?.length) {
          setNotice(r.save.conflict);
          void queryClient.invalidateQueries({ queryKey: ['revisions', record.id] });
        }
        setFieldErrors((errors) => withoutKeys(errors, Object.keys(patch)));
        // The server rescaled the lines with this pax; a newer pax still waits for its own save.
        if ('pax' in patch && dirtyHeader.current.pax === undefined) setPaxWaiting(false);
      } catch (error) {
        ok = false;
        dirtyHeader.current = { ...patch, ...dirtyHeader.current };
        // No answer: the server may have this text. The next save says it was this device's.
        if (isNetworkError(error)) unanswered.current = (await sentBefore(body)).sentBefore;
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
          const saved = await apiJson<RecordData>(
            `/api/records/${record.id}/lines`,
            'PUT',
            linesBody(snapshot),
          );
          void keep(`/api/records/${record.id}`, saved);
          setLineErrors({});
          setNotice(saved.notice ?? undefined);
          const answered = new Set(saved.lines.map((s) => s.id));
          // Added on another device: shown after this device's lines, and known from now on.
          const added = saved.lines
            .filter((s) => !known.current.has(s.id))
            .map((s) => fromServer(s, nextKey.current++));
          for (const l of added) known.current.add(l.id);
          // Gone here and from the server: nothing left to remove.
          const shown = new Set(latest.current.map((l) => l.id));
          for (const id of known.current)
            if (!answered.has(id) && !shown.has(id)) known.current.delete(id);
          setLines((all) => [...mergeAnswer(all, sent, saved.lines), ...added]);
        } catch (error) {
          ok = false;
          dirtyLines.current = true;
          refused(error, sent);
        }
      }
    }
    if (ok) inFlight.current = {};
    persistNow();
    const kept = await persisted.current;
    // Read after that write: something typed meanwhile is neither saved nor on the device yet.
    const typed = Object.keys(dirtyHeader.current).length > 0 || dirtyLines.current;
    if (persistTimer.current !== undefined || (ok && typed)) setState('waiting');
    else if (ok) setState('saved');
    else setState(navigator.onLine || !kept ? 'failed' : 'offline');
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
      Object.keys(dirtyHeader.current).length > 0 ||
      dirtyLines.current ||
      running.current !== null ||
      (submitQueued.current && !navigator.onLine);
    if (!waiting) {
      setState('saved');
      return Promise.resolve(true);
    }
    if (!navigator.onLine) {
      // Written a moment after the last change, which says so (persist); else now (a retry).
      if (persistTimer.current === undefined) persistNow();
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
    persist();
    setState('waiting');
    const now = Date.now();
    firstChange.current ??= now;
    const wait = Math.max(0, Math.min(SAVE_AFTER_MS, SAVE_WITHIN_MS - (now - firstChange.current)));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), wait);
  };
  // This record saves itself while open; what waited on the device goes first. On opening and
  // back online: the changes, then the photos, then a submit asked for offline, once both are in.
  // Closed, what is left waits on the device and is sent from there.
  useEffect(() => {
    setActive(record.id);
    const online = () =>
      void flush()
        .then(async (ok) => {
          const photosLeft = await sendPhotos(record.id);
          if (ok && photosLeft === 0 && submitQueued.current) await submitNow();
          return undefined;
        })
        .catch((error: unknown) => setNotice(error instanceof Error ? error.message : undefined));
    if (navigator.onLine) online();
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('online', online);
      clearTimeout(timer.current);
      persistNow();
      setActive(null);
      void persisted.current.then(syncAll);
    };
    // flush reads refs only, so the first one is as good as any.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Leaving the editor inside the app saves first; if it cannot (no network, a refused value),
  // the student is asked. Closing the tab with changes waiting asks too.
  // Everything else waits safely on the device; only a value the server would refuse is lost.
  const leaving = useBlocker({
    shouldBlockFn: async () => {
      if (!unsaved()) return false;
      persistNow();
      // A save on a weak connection gets a few seconds, then the student decides.
      await Promise.race([flush(), new Promise((done) => setTimeout(done, LEAVE_WAIT_MS))]);
      return heldBackNow.current || editorDirty.current;
    },
    enableBeforeUnload: () => heldBackNow.current || editorDirty.current,
    withResolver: true,
  });

  // The method and notes as their fields start: put back from an earlier version, they start again.
  const [texts, setTexts] = useState(() => ({
    key: 0,
    method: waitingPatch.method ?? record.method,
    notes: waitingPatch.notes ?? record.notes,
  }));
  // The method as last typed or put back: the offline submit checks it (review of A20).
  const methodNow = useRef(texts.method);
  // A sheet opened by mistake gives its place back while nothing is on it (audit A8); the server
  // decides, under the dish's places lock.
  const navigate = useNavigate();
  const givingBack = useAction();
  const untouched =
    record.methodVersion === 1 &&
    record.notesVersion === 1 &&
    record.photos.length === 0 &&
    record.returnedAt === null;
  const giveBack = () =>
    void givingBack.run(async () => {
      await apiJson(`/api/records/${record.id}`, 'DELETE');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['records', record.sessionId] }),
        queryClient.invalidateQueries({ queryKey: ['records', 'mine'] }),
      ]);
      await navigate({ to: '/' });
    });

  /** Puts an earlier text back (audit A22), once everything typed is on the server. */
  async function restore(revision: Revision): Promise<void> {
    if (!(await flush()) || Object.keys(dirtyHeader.current).length > 0)
      throw new ApiError(0, 'unsaved', r.revisions.unsaved);
    await oneAtATime(record.id, async () => {
      const saved = await apiJson<RecordData>(
        `/api/records/${record.id}/revisions/${revision.id}/restore`,
        'POST',
        { baseVersion: textVersions.current[revision.section] },
      );
      void keep(`/api/records/${record.id}`, saved);
      textVersions.current = { method: saved.methodVersion, notes: saved.notesVersion };
      // Typed while it was on its way: that is what will be saved, so that is what is shown.
      const { method = saved.method, notes = saved.notes } = dirtyHeader.current;
      setTexts((now) => ({ key: now.key + 1, method, notes }));
      methodNow.current = method;
    });
    await queryClient.invalidateQueries({ queryKey: ['revisions', record.id] });
  }

  /** Signs the record off (J5.5). Offline, it waits on the device and goes when online. */
  async function submitNow(): Promise<void> {
    try {
      const done = await oneAtATime(record.id, () =>
        apiJson<RecordData>(
          `/api/records/${record.id}/submit`,
          'POST',
          submitFrom.current === undefined ? undefined : { returnedAt: submitFrom.current },
        ),
      );
      submitQueued.current = false;
      persistNow();
      void keep(`/api/records/${record.id}`, done);
      // The screen shows the signed-off record from here on.
      queryClient.setQueryData(['record', record.id], done);
    } catch (error) {
      if (isNetworkError(error)) {
        submitQueued.current = true;
        persistNow();
        // Neither sent nor kept: the student must know, and try again.
        if (!(await persisted.current)) throw new ApiError(0, 'unreachable', t.app.unreachable);
        setNotice(r.submit.queued);
        return;
      }
      if (error instanceof ApiError && error.code === 'stale') {
        // Returned since the submit was asked for: the student reads the note and submits again.
        submitQueued.current = false;
        persistNow();
        setNotice(error.message);
        await queryClient.invalidateQueries({ queryKey: ['record', record.id] });
        return;
      }
      if (error instanceof ApiError && error.status === 409) {
        // Submitted already (an earlier try reached the server): show what it has.
        submitQueued.current = false;
        persistNow();
        await queryClient.invalidateQueries({ queryKey: ['record', record.id] });
        return;
      }
      if (error instanceof ApiError && error.status === 400) {
        // Turned down (something missing): the student fixes it and submits again.
        submitQueued.current = false;
        persistNow();
      }
      throw error;
    }
  }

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
        if (key === 'method') methodNow.current = value;
        dirtyHeader.current = { ...dirtyHeader.current, [key]: value };
        scheduleRef.current();
      },
      pax: (pax) => {
        if (!Number.isInteger(pax) || pax < 1 || pax > 500) return;
        set('pax', pax);
        setPaxWaiting(true);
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
  // Stable across renders, so a row redraws only when its own line changes.
  const actions = useMemo<TableActions>(() => {
    const changeAll = (update: (all: Line[]) => Line[]) => {
      setLines(update);
      dirtyLines.current = true;
      scheduleRef.current();
    };
    return {
      save: (key, d) => {
        if (key === null) {
          const name = d.name ?? '';
          const match = byName.get(normalizeName(name));
          const quantity = d.quantity ?? null;
          // Its id is made here, so a save sent twice (the first answer lost) adds it once (rule 1).
          const id = uuidv7();
          known.current.add(id);
          const added: Line = {
            key: nextKey.current++,
            id,
            ingredientName: name,
            ingredientId: match?.id ?? null,
            request: null,
            quantity,
            baseQuantity: null,
            baseUnitId: null,
            unitId: d.unitId ?? (quantity === null ? null : (match?.defaultUnitId ?? null)),
            miseEnPlace: d.mise ?? null,
            isManual: true,
            rate: d.rate ?? null,
            unpriced: d.unpriced ?? false,
            amountPaise: null,
            edited: true,
            // A name not in the catalogue is asked for (J2.6).
            requestIt: !match,
          };
          changeAll((all) => [...all, added]);
          return;
        }
        // Only what the editor changed goes over the line as it is now (ADR-0004 rule 5).
        changeAll((all) =>
          all.map((l) => {
            if (l.key !== key) return l;
            const next: Line = { ...l, edited: true };
            if (d.name !== undefined) {
              const match = byName.get(normalizeName(d.name));
              // A different word is a new question: its old request (turned down, or waiting) no
              // longer applies, and a name still not in the catalogue is asked for.
              const request =
                !match && normalizeName(d.name) === normalizeName(l.savedName ?? '')
                  ? l.request
                  : null;
              Object.assign(next, {
                ingredientName: d.name,
                ingredientId: match?.id ?? null,
                request,
                requestIt: !match && request === null,
              });
            }
            if (d.quantity !== undefined) next.quantity = d.quantity;
            if (d.unitId !== undefined) next.unitId = d.unitId;
            if (d.mise !== undefined) next.miseEnPlace = d.mise;
            if (d.rate !== undefined) next.rate = d.rate;
            if (d.unpriced !== undefined) next.unpriced = d.unpriced;
            if (d.manual !== undefined) {
              next.isManual = d.manual;
              // Taking the suggestion back is said to the server once; typing again cancels it.
              next.followPax = !d.manual && l.isManual && l.baseQuantity !== null;
            }
            return next;
          }),
        );
        // Changed in the editor: what the server last refused about it is for the next save to say.
        setLineErrors((errors) => {
          const rest = { ...errors };
          delete rest[key];
          return rest;
        });
      },
      move: (index, by) =>
        changeAll((all) => {
          const next = [...all];
          const [line] = next.splice(index, 1);
          if (line) next.splice(index + by, 0, line);
          // The two rows that changed places are not saved until the server has the new order.
          return next.map((l, i) =>
            i === index || i === index + by ? { ...l, touched: true } : l,
          );
        }),
      remove: (key) => changeAll((all) => all.filter((x) => x.key !== key)),
    };
  }, [byName]);
  const lookup = useMemo(() => (name: string) => byName.get(normalizeName(name)), [byName]);
  const costUnits = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);
  // Lines that should have a price and cannot be costed: the submit says so, and still submits.
  const missingRates = confirming
    ? costItems(lines, costUnits).filter((i) => i.paise === null && !i.unpriced).length
    : 0;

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
      {record.returnNote && record.returnedAt ? (
        <Card className="flex flex-col gap-2 border-warning p-5">
          <h2 className="font-display text-lg font-semibold">
            {m.panel.returned(dateTime(record.returnedAt))}
          </h2>
          <p className="whitespace-pre-wrap text-sm">{record.returnNote}</p>
        </Card>
      ) : null}
      <Notice>{notice}</Notice>
      {/* J11.2: earlier batches' best of this dish, while the student cooks it. */}
      <ShowcaseStrip dishId={record.dishId} />
      <SaveStatus
        state={leavesOut ? 'failed' : state}
        problem={leavesOut ? r.save.held : problem}
        onRetry={() => void flush()}
      />
      <HeaderCard
        header={header}
        errors={fieldErrors}
        basePax={record.basePax}
        actions={fieldActions}
        activity={record.kind === 'activity'}
      />

      <Card className="flex flex-col gap-4 p-5">
        <h2 className="font-display text-lg font-semibold">
          {record.kind === 'activity' ? r.activity.lines : r.lines}
        </h2>
        <IngredientTable
          activity={record.kind === 'activity'}
          lines={lines}
          lineErrors={lineErrors}
          paxWaiting={paxWaiting}
          sheet={leavesOut ? 'failed' : state}
          units={units}
          unitOptions={unitOptions}
          datalist={datalist}
          lookup={lookup}
          basePax={record.basePax}
          pax={header.pax}
          max={MAX_LINES}
          actions={actions}
          onDirty={onEditorDirty}
        />
      </Card>

      <DishCard
        activity={record.kind === 'activity'}
        recordId={record.id}
        reference={record.referenceMethod ?? ''}
        textKey={texts.key}
        method={texts.method}
        notes={texts.notes}
        yieldPortions={header.yieldPortions}
        portionSize={header.portionSize}
        portionUnitId={header.portionUnitId}
        errors={fieldErrors}
        units={units}
        actions={fieldActions}
      />
      <EarlierVersions recordId={record.id} onRestore={restore} />
      <Photos recordId={record.id} initial={record.photos} />
      <Button size="lg" wide onClick={() => setConfirming(true)}>
        <Send aria-hidden className="size-4" />
        {r.submit.action}
      </Button>
      {untouched ? (
        <div className="flex flex-col gap-2">
          <Problem>{givingBack.error}</Problem>
          <Button variant="ghost" loading={givingBack.busy} onClick={giveBack}>
            {r.giveBack.action}
          </Button>
          <p className="text-sm text-text-muted">{r.giveBack.lead}</p>
        </div>
      ) : null}
      <Sheet
        open={confirming}
        onOpenChange={setConfirming}
        title={r.submit.title}
        description={r.submit.lead(studentName)}
      >
        <div className="flex flex-col gap-3">
          {missingRates > 0 && record.kind !== 'activity' ? (
            <p className="text-sm font-semibold text-warning">
              {r.costing.submitWarning(missingRates)}
            </p>
          ) : null}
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
                // Offline, the submit waits on the device with the changes, and goes when online.
                // Asked on the sheet as the student sees it now (audit A21).
                submitFrom.current = record.returnedAt;
                if (!navigator.onLine) {
                  // What the server would refuse is said now, not after the phone said queued.
                  // The method as typed, saved or not: the header state keeps the one it opened with.
                  const missing = missingForSubmit(record.kind, methodNow.current, latest.current);
                  if (missing.length > 0) {
                    submitting.setError(
                      missing
                        .map((k) =>
                          k === 'method' && record.kind === 'activity'
                            ? r.submit.missing.procedure
                            : r.submit.missing[k],
                        )
                        .join(' '),
                    );
                    return;
                  }
                  submitQueued.current = true;
                  persistNow();
                  setConfirming(false);
                  // Refused by the phone: the line above says "Not saved", with a way to try again.
                  if (await persisted.current) setNotice(r.submit.queued);
                  return;
                }
                // Everything typed reaches the server before the sheet is signed off.
                await flush();
                if (
                  heldBackNow.current ||
                  Object.keys(dirtyHeader.current).length > 0 ||
                  dirtyLines.current
                ) {
                  submitting.setError(r.submit.notSaved);
                  return;
                }
                // The photos go before the sheet is signed off, or it is not submitted yet.
                if ((await sendPhotos(record.id)) > 0) {
                  submitting.setError(r.submit.photosWaiting);
                  return;
                }
                await submitNow();
                setConfirming(false);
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
  activity,
}: {
  header: Header;
  errors: FieldErrors;
  basePax: number;
  actions: FieldActions;
  /** An activity (ADR-0028): covers, not pax; nothing is cooked. */
  activity: boolean;
}) {
  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{r.header}</h2>
      <div className="grid grid-cols-2 gap-3">
        {/* On a phone the date and the pax stepper each take a whole row: side by side they overlapped. */}
        <PickerField
          className="col-span-2 sm:col-span-1"
          label={r.date}
          type="date"
          value={header.recordOn}
          onChange={(e) => e.target.value && actions.set('recordOn', e.target.value)}
          error={errors.recordOn}
        />
        <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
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
              label={activity ? r.activity.covers : r.pax}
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
        {activity ? null : (
          <>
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
          </>
        )}
      </div>
      <p className="text-sm text-text-muted">
        {activity ? r.activity.coversHint(basePax) : r.paxHint(basePax)}
      </p>
    </Card>
  );
});

const DishCard = memo(function DishCard({
  activity,
  recordId,
  reference,
  textKey,
  method,
  notes,
  yieldPortions,
  portionSize,
  portionUnitId,
  errors,
  units,
  actions,
}: {
  activity: boolean;
  recordId: string;
  reference: string;
  /** Changes when an earlier text is put back, so the fields start again from it. */
  textKey: number;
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
      <MethodField
        textKey={textKey}
        activity={activity}
        recordId={recordId}
        initial={method}
        reference={reference}
        onType={(value) => actions.text('method', value)}
      />
      {activity ? null : (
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
      )}
      <OwnText
        textKey={textKey}
        label={activity ? r.activity.notes : r.notes}
        initial={notes}
        maxLength={4000}
        onType={(value) => actions.text('notes', value)}
      />
    </Card>
  );
});

/**
 * The method (J5.2): its own text while typed, spelling and grammar suggestions from Harper on the
 * phone, and "Improve my method", which shows a rewrite next to the student's text to take or
 * leave. When AI help is unavailable the screen says why and the rest keeps working.
 */
function MethodField({
  activity,
  recordId,
  textKey,
  initial,
  reference,
  onType,
}: {
  activity: boolean;
  recordId: string;
  /** Changes when an earlier text is put back: the field takes `initial` again. */
  textKey: number;
  initial: string;
  /** The college's standard method, as it was when the sheet was made (Phase 15c). */
  reference: string;
  onType: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const [shown, setShown] = useState(textKey);
  if (shown !== textKey) {
    setShown(textKey);
    setValue(initial);
  }
  // Asking before the reference replaces text the student has written.
  const [replacing, setReplacing] = useState(false);
  // Open at first while nothing is written; then as the student leaves it (typing never shuts it).
  const [referenceOpen, setReferenceOpen] = useState(!initial.trim());
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [grammarProblem, setGrammarProblem] = useState<string>();
  const [improved, setImproved] = useState<string>();
  // What the suggestion changed, worked out once per suggestion.
  const changes = useMemo(
    () => (improved === undefined ? undefined : wordDiff(value, improved)),
    // The student's text cannot change while the comparison is open.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [improved],
  );
  const ai = useAction();
  const change = (next: string) => {
    setValue(next);
    onType(next);
  };
  const runCheck = async () => {
    setChecking(true);
    setGrammarProblem(undefined);
    try {
      setSuggestions(await check(value));
    } catch {
      setGrammarProblem(navigator.onLine ? r.grammar.failed : r.grammar.offline);
    } finally {
      setChecking(false);
    }
  };
  const apply = (s: Suggestion, replacement: string) => {
    change(value.slice(0, s.start) + replacement + value.slice(s.end));
    // Positions after the change have moved: check again for the rest.
    setSuggestions(null);
  };
  return (
    <div className="flex flex-col gap-3">
      {reference.trim() ? (
        // Open while the student has written nothing: it is where they start.
        <details
          className="rounded-md bg-surface-sunken px-4 py-1 text-sm"
          open={referenceOpen}
          onToggle={(e) => setReferenceOpen(e.currentTarget.open)}
        >
          <summary className="min-h-11 cursor-pointer py-3 font-semibold">
            {activity ? r.activity.reference : r.reference.title}
          </summary>
          <p className="whitespace-pre-wrap pb-3">{reference}</p>
          {replacing ? (
            <div
              role="group"
              aria-label={r.reference.replaceAsk}
              className="flex flex-col gap-2 pb-3"
            >
              <p className="font-semibold">{r.reference.replaceAsk}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" autoFocus onClick={() => setReplacing(false)}>
                  {r.reference.keep}
                </Button>
                <Button
                  onClick={() => {
                    change(reference);
                    setSuggestions(null);
                    setReplacing(false);
                  }}
                >
                  {r.reference.replace}
                </Button>
              </div>
            </div>
          ) : value.trim() === reference.trim() ? null : (
            <div className="pb-3">
              <Button
                variant="secondary"
                onClick={() => {
                  if (value.trim()) setReplacing(true);
                  else {
                    change(reference);
                    setSuggestions(null);
                  }
                }}
              >
                {r.reference.start}
              </Button>
            </div>
          )}
        </details>
      ) : null}
      <TextAreaField
        mono={false}
        label={activity ? r.activity.method : r.method}
        description={r.methodHint}
        value={value}
        maxLength={20_000}
        onChange={(e) => {
          change(e.target.value);
          setSuggestions(null);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          loading={checking}
          disabled={!value.trim()}
          onClick={() => void runCheck()}
        >
          <SpellCheck aria-hidden className="size-4" />
          {r.grammar.check}
        </Button>
        <Button
          variant="secondary"
          loading={ai.busy}
          // The whole method or nothing: a rewrite of its first part would replace all of it.
          disabled={!value.trim() || value.length > AI_MAX_CHARS}
          onClick={() =>
            void ai.run(async () => {
              if (!navigator.onLine) {
                ai.setError(r.ai.offline);
                return;
              }
              const answer = await apiJson<{ improved: string }>(
                `/api/records/${recordId}/improve`,
                'POST',
                { text: value },
              );
              setImproved(answer.improved);
            })
          }
        >
          <Sparkles aria-hidden className="size-4" />
          {r.ai.improve}
        </Button>
      </div>
      <p className="text-xs text-text-muted">
        {value.length > AI_MAX_CHARS ? r.ai.tooLong(AI_MAX_CHARS) : r.grammar.size}
      </p>
      <p className="text-xs text-text-muted">{r.ai.noNames}</p>
      {suggestions?.length === 0 ? (
        <p className="text-sm text-text-muted">{r.grammar.none}</p>
      ) : null}
      {suggestions && suggestions.length > 0 ? (
        <ul className="flex flex-col gap-2" aria-label={r.grammar.list}>
          {suggestions.map((s) => (
            <li key={`${s.start}-${s.end}`} className="rounded-md border border-border p-3 text-sm">
              <p>
                <strong>“{value.slice(s.start, s.end)}”</strong> {s.message}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {s.replacements.map((option) => (
                  <Button key={option || 'remove'} variant="ghost" onClick={() => apply(s, option)}>
                    {option ? r.grammar.use(option) : r.grammar.remove}
                  </Button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <Problem>{grammarProblem ?? ai.error}</Problem>
      <Sheet
        open={improved !== undefined}
        onOpenChange={(open) => (open ? undefined : setImproved(undefined))}
        title={r.ai.title}
        description={r.ai.lead}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <section>
            <h3 className="mb-1 text-sm font-semibold">{r.ai.yours}</h3>
            <p className="whitespace-pre-wrap text-sm">
              {changes?.before.map((piece, i) =>
                piece.changed ? (
                  <del key={i} className="rounded-sm bg-danger-soft text-danger">
                    {piece.text}
                  </del>
                ) : (
                  piece.text
                ),
              )}
            </p>
          </section>
          <section>
            <h3 className="mb-1 text-sm font-semibold">{r.ai.suggested}</h3>
            <p className="whitespace-pre-wrap text-sm">
              {changes?.after.map((piece, i) =>
                piece.changed ? (
                  <ins key={i} className="rounded-sm bg-success-soft text-success no-underline">
                    {piece.text}
                  </ins>
                ) : (
                  piece.text
                ),
              )}
            </p>
          </section>
        </div>
        <p className="mt-2 text-xs text-text-muted">{r.ai.marked}</p>
        <div className="mt-4 flex flex-col gap-2">
          <Button
            wide
            onClick={() => {
              if (improved !== undefined) change(improved);
              setImproved(undefined);
            }}
          >
            {r.ai.use}
          </Button>
          <Button variant="ghost" wide onClick={() => setImproved(undefined)}>
            {r.ai.keep}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

/** A long text that keeps its own value while typed, so typing redraws only this field. */
/** One text replaced on the sheet (audit A22). */
interface Revision {
  id: string;
  section: 'method' | 'notes';
  reason: string;
  content: string;
  createdAt: string;
}

/**
 * Earlier versions of the method and notes, newest first: kept when two devices saved at once, when
 * the sheet was returned, or when one was put back (ADR-0004 rule 4). Shown only when there are any,
 * and only online; the student puts one back.
 */
function EarlierVersions({
  recordId,
  onRestore,
}: {
  recordId: string;
  onRestore: (revision: Revision) => Promise<void>;
}) {
  const revisions = useQuery({
    queryKey: ['revisions', recordId],
    queryFn: () => apiJson<Revision[]>(`/api/records/${recordId}/revisions`),
    retry: false,
  });
  const action = useAction();
  if (!revisions.data?.length) return null;
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-display text-lg font-semibold">{r.revisions.title}</h2>
      <p className="text-sm text-text-muted">{r.revisions.lead}</p>
      <Problem>{action.error}</Problem>
      {revisions.data.map((v) => (
        <details key={v.id} className="rounded-md border border-border p-3 text-sm">
          <summary className="cursor-pointer">
            {v.section === 'notes' ? r.notes : r.method} · {r.revisions.reason[v.reason] ?? ''} ·{' '}
            {dateTime(v.createdAt)}
          </summary>
          <p className="mt-2 whitespace-pre-wrap">{v.content}</p>
          <Button
            className="mt-2"
            variant="secondary"
            loading={action.busy}
            onClick={() => void action.run(() => onRestore(v))}
          >
            {r.revisions.use}
          </Button>
        </details>
      ))}
    </Card>
  );
}

function OwnText({
  textKey,
  label,
  description,
  initial,
  maxLength,
  onType,
}: {
  /** Changes when an earlier text is put back: the field takes `initial` again. */
  textKey: number;
  label: string;
  description?: string;
  initial: string;
  maxLength: number;
  onType: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const [shown, setShown] = useState(textKey);
  if (shown !== textKey) {
    setShown(textKey);
    setValue(initial);
  }
  return (
    <TextAreaField
      mono={false}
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
/** A review as its reader may see it: parts the college hides from students are absent. */
export function ReviewCard({ review }: { review: Review }) {
  return (
    <Card className="flex flex-col gap-2 p-5">
      <h2 className="font-display text-lg font-semibold">{m.review.title}</h2>
      {typeof review.rating === 'number' ? <p>{m.review.rating(review.rating)}</p> : null}
      {typeof review.marksAwarded === 'number' && typeof review.marksMax === 'number' ? (
        <p>{m.review.marks(review.marksAwarded, review.marksMax)}</p>
      ) : null}
      {review.feedback ? <p className="whitespace-pre-wrap">{review.feedback}</p> : null}
      <p className="text-sm text-text-muted">
        {review.status === 'signed_off' && review.signoffName && review.signedOffAt
          ? m.review.signedOff(review.signoffName, dateTime(review.signedOffAt))
          : m.review.draft}
      </p>
    </Card>
  );
}

export function ReadOnly({
  record,
  units,
  showReview = true,
}: {
  record: RecordData;
  units: Unit[];
  /** Off where the review is shown as a form beside it. */
  showReview?: boolean;
}) {
  const unitCode = (id: string | null) => units.find((u) => u.id === id)?.code ?? '';
  // A sheet from before costing, with no rate anywhere, shows no cost at all. A record kept on the
  // phone by an app from before costing has no rate fields at all.
  const lines = record.lines.map((l) => ({
    ...l,
    rate: l.rate ?? null,
    unpriced: l.unpriced ?? false,
    amountPaise: l.amountPaise ?? null,
  }));
  const costed = record.kind !== 'activity' && lines.some((l) => l.rate !== null || l.unpriced);
  const costUnits = new Map(units.map((u) => [u.id, u]));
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
          {r.date}: {dateLabel(record.recordOn)}
        </span>
        <span>
          {record.kind === 'activity' ? r.activity.covers : r.pax}: {record.pax}
        </span>
        {record.kind === 'activity' ? null : (
          <>
            <span>
              {r.time}: {record.cookingTimeMin ?? '–'}
            </span>
            <span>
              {r.temperature}: {record.temperatureC ?? '–'}
            </span>
          </>
        )}
      </Card>
      <Card className="px-4">
        {/* Named, so materials are not read as ingredients (16f acceptance). */}
        <h2 className="pt-4 font-display text-lg font-semibold">
          {record.kind === 'activity' ? r.activity.lines : r.lines}
        </h2>
        <ul>
          {lines.map((l) => (
            <IngredientLine
              key={l.id}
              name={l.ingredientName}
              quantity={l.quantity === null ? '' : formatQuantity(l.quantity)}
              unit={unitCode(l.unitId)}
              prep={l.miseEnPlace ?? undefined}
              manual={l.isManual && l.baseQuantity !== null}
              manualLabel={r.manual}
              {...(costed
                ? {
                    // As saved; when not costed, why (no rate, no quantity, a rate in another kind of unit).
                    amount:
                      l.amountPaise !== null
                        ? formatRupees(l.amountPaise)
                        : amountOf(lineCost(costLine(l), costUnits)).text,
                    ...(l.rate
                      ? {
                          rate: `${formatRupees(l.rate.pricePaise)} ${r.costing.per} ${formatQuantity(l.rate.quantity)} ${unitCode(l.rate.unitId)} · ${r.costing.sources[l.rate.source] ?? ''}`,
                        }
                      : {}),
                  }
                : {})}
            />
          ))}
        </ul>
        {/* The amounts as saved: what was submitted is what shows, whatever changes later. */}
        {costed ? (
          <div className="pb-4">
            <CostSummary
              items={lines.map((l) => ({
                name: l.ingredientName,
                paise: l.amountPaise,
                unpriced: l.unpriced,
              }))}
              pax={record.pax}
            />
          </div>
        ) : null}
      </Card>
      {record.photos.length > 0 ? (
        <Card className="p-5">
          <h2 className="mb-3 font-display text-lg font-semibold">{r.photos.title}</h2>
          <PhotoGrid
            photos={record.photos.map((p, i) => ({
              id: p.id,
              name: r.photos.name(i + 1),
              src: `/api/media/${p.id}?size=thumb`,
              ...(p.credit ? { credit: p.credit } : {}),
            }))}
            max={record.photos.length}
            addLabel=""
            countLabel={r.photos.count(record.photos.length)}
          />
          {record.photos.some((p) => p.late) ? (
            <p className="mt-3">
              <Badge tone="warning">
                {r.photos.late(
                  record.photos
                    .flatMap((p, i) => (p.late ? [r.photos.name(i + 1)] : []))
                    .join(', '),
                )}
              </Badge>
            </p>
          ) : null}
        </Card>
      ) : null}
      {record.method ? (
        <Card className="whitespace-pre-wrap p-5">
          <h2 className="mb-2 font-display text-lg font-semibold">
            {record.kind === 'activity' ? r.activity.method : r.method}
          </h2>
          {record.method}
        </Card>
      ) : null}
      {record.notes ? (
        <Card className="whitespace-pre-wrap p-5">
          <h2 className="mb-2 font-display text-lg font-semibold">
            {record.kind === 'activity' ? r.activity.notes : r.notes}
          </h2>
          {record.notes}
        </Card>
      ) : null}
      {showReview && record.review ? <ReviewCard review={record.review} /> : null}
    </div>
  );
}

/** The dish's photos: taken with the camera, prepared on the phone, kept on the device, then sent. */
function Photos({ recordId, initial }: { recordId: string; initial: Photo[] }) {
  const [photos, setPhotos] = useState(initial);
  const [waiting, setWaiting] = useState<(PendingPhoto & { url: string })[]>([]);
  const [credit, setCredit] = useState('');
  const action = useAction();
  const picker = useRef<HTMLInputElement>(null);

  // Photos waiting on the device, shown from their own bytes. The editor sends them on opening
  // and when the network is back; when one leaves the device, the server's copy is shown.
  useEffect(() => {
    let urls: string[] = [];
    let before = -1;
    const load = () =>
      void pendingPhotos(recordId)
        .then(async (list) => {
          for (const url of urls) URL.revokeObjectURL(url);
          const shown = list.map((p) => ({ ...p, url: URL.createObjectURL(p.blob) }));
          urls = shown.map((p) => p.url);
          setWaiting(shown);
          if (before >= 0 && list.length < before)
            setPhotos((await apiJson<RecordData>(`/api/records/${recordId}`)).photos);
          before = list.length;
          return undefined;
        })
        .catch(() => undefined);
    load();
    const stop = onChange(load);
    return () => {
      stop();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [recordId]);

  const add = (file: File) =>
    void action.run(async () => {
      const blob = await photoForUpload(file).catch(() => {
        throw new ApiError(413, 'too_large', r.photos.tooLarge);
      });
      const photo: PendingPhoto = {
        clientId: uuidv7(),
        recordId,
        blob,
        credit: credit.trim(),
        // A camera photo's file time is when it was taken; the server never trusts it for deadlines.
        capturedAt: new Date(file.lastModified || Date.now()).toISOString(),
      };
      // On the device first, so a lost connection or a closed tab loses nothing.
      await write('photos', photo.clientId, photo).catch(() => {
        throw new ApiError(507, 'phone_full', r.photos.phoneFull);
      });
      setCredit('');
      await sendPhotos(recordId);
    });
  const remove = (id: string) =>
    void action.run(async () => {
      if (waiting.some((p) => p.clientId === id)) {
        await removeStored('photos', id);
        return;
      }
      await apiJson(`/api/media/${id}/remove`, 'POST');
      setPhotos((all) => all.filter((p) => p.id !== id));
    });
  const shown = [
    ...photos.map((p) => ({
      id: p.id,
      src: `/api/media/${p.id}?size=thumb`,
      credit: p.credit ?? undefined,
    })),
    ...waiting.map((p) => ({ id: p.clientId, src: p.url, credit: p.problem ?? r.photos.waiting })),
  ];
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
        photos={shown.map((p, i) => ({
          id: p.id,
          name: r.photos.name(i + 1),
          src: p.src,
          ...(p.credit ? { credit: p.credit } : {}),
        }))}
        max={MAX_PHOTOS}
        addLabel={action.busy ? r.photos.adding : r.photos.add}
        countLabel={r.photos.count(shown.length)}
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
