// The ingredient table of a record (Kishan, 13 Dec 2026): one compact row per ingredient, and an
// editor that opens on a tap with an explicit Save. Each row says whether its change is saved.
// The editor only hands a finished line to the record's own save; nothing here talks to the server.
import { formatQuantity, scaleQuantity } from '@praxis/shared';
import { Badge, Button, Sheet, SelectField, TextField } from '@praxis/ui';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleAlert,
  CloudOff,
  LoaderCircle,
  PencilLine,
  Plus,
  Trash2,
} from 'lucide-react';
import { memo, useEffect, useId, useState, type ReactNode } from 'react';
import { r } from '../messages-records.ts';
import { rowStatus, type Line, type RowStatus, type SaveState } from './record-lines.ts';

export type { SaveState } from './record-lines.ts';

/**
 * What the editor hands back, checked: for a new line every field; for a line already there only
 * the fields changed against the line as the editor opened it, so a change another phone made
 * meanwhile to another field is kept (ADR-0004 rule 5).
 */
export interface LineDraft {
  name?: string;
  quantity?: number | null;
  unitId?: string | null;
  mise?: string | null;
  /** False when the student took the suggested quantity, which then follows the pax. */
  manual?: boolean;
}

export interface TableActions {
  /** A changed line (by key) or a new one (key null). */
  save: (key: number | null, draft: LineDraft) => void;
  move: (index: number, by: -1 | 1) => void;
  remove: (key: number) => void;
}

interface Unit {
  id: string;
  code: string;
}

const STATUS: Record<RowStatus, { label: string; tone: string; icon: ReactNode }> = {
  saved: {
    label: r.table.saved,
    tone: 'text-success',
    icon: <Check aria-hidden className="size-3.5" />,
  },
  saving: {
    label: r.table.saving,
    tone: 'text-text-muted',
    icon: <LoaderCircle aria-hidden className="size-3.5 animate-spin" />,
  },
  waiting: {
    label: r.table.waiting,
    tone: 'text-warning',
    icon: <PencilLine aria-hidden className="size-3.5" />,
  },
  offline: {
    label: r.table.offline,
    tone: 'text-warning',
    icon: <CloudOff aria-hidden className="size-3.5" />,
  },
  failed: {
    label: r.table.failed,
    tone: 'text-danger',
    icon: <CircleAlert aria-hidden className="size-3.5" />,
  },
  problem: {
    label: r.table.problem,
    tone: 'text-danger',
    icon: <CircleAlert aria-hidden className="size-3.5" />,
  },
};

export function IngredientTable({
  lines,
  lineErrors,
  paxWaiting,
  sheet,
  units,
  unitOptions,
  datalist,
  lookup,
  basePax,
  pax,
  max,
  actions,
  onDirty,
}: {
  lines: Line[];
  lineErrors: Record<number, Record<string, string>>;
  /** A pax change waits for the server. */
  paxWaiting: boolean;
  sheet: SaveState;
  units: Unit[];
  unitOptions: { value: string; label: string }[];
  datalist: ReactNode;
  /** The catalogue ingredient a typed name is, if any, with its default unit. */
  lookup: (name: string) => { defaultUnitId: string } | undefined;
  basePax: number;
  pax: number;
  max: number;
  actions: TableActions;
  /** Whether the open editor holds changes not saved yet: leaving the record asks first. */
  onDirty: (dirty: boolean) => void;
}) {
  // The row being edited, by key; 'new' for a line not added yet.
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const codeOf = (id: string | null) => units.find((u) => u.id === id)?.code ?? '';
  const index = typeof editing === 'number' ? lines.findIndex((l) => l.key === editing) : -1;
  const line = index >= 0 ? lines[index] : undefined;

  return (
    <>
      {datalist}
      {lines.length === 0 ? <p className="text-text-muted">{r.noLines}</p> : null}
      {lines.length > 0 ? (
        <div className="-mx-2 flex flex-col">
          <div
            aria-hidden
            className="hidden grid-cols-[2rem_minmax(0,1fr)_minmax(0,12rem)_8rem_9rem] gap-3 px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-text-muted md:grid"
          >
            <span>#</span>
            <span>{r.table.ingredient}</span>
            <span>{r.mise}</span>
            <span className="text-right">{r.quantity}</span>
            <span>{r.table.state}</span>
          </div>
          <ol className="flex flex-col divide-y divide-border border-y border-border">
            {lines.map((l, i) => (
              <Row
                key={l.key}
                line={l}
                index={i}
                unit={codeOf(l.unitId)}
                baseUnit={codeOf(l.baseUnitId)}
                suggested={suggestedFor(l, basePax, pax)}
                status={rowStatus(l, sheet, lineErrors[l.key] !== undefined, paxWaiting)}
                problem={Object.values(lineErrors[l.key] ?? {})[0]}
                onOpen={setEditing}
              />
            ))}
          </ol>
        </div>
      ) : null}
      <Button variant="secondary" onClick={() => setEditing('new')} disabled={lines.length >= max}>
        <Plus aria-hidden className="size-4" />
        {r.add}
      </Button>
      {lines.length >= max ? <p className="text-sm text-text-muted">{r.full}</p> : null}
      {editing !== null && (editing === 'new' || line) ? (
        <LineEditor
          // A fresh form for each line opened.
          key={editing}
          line={line}
          index={editing === 'new' ? lines.length : index}
          count={lines.length}
          basePax={basePax}
          pax={pax}
          unitOptions={unitOptions}
          problem={line ? lineErrors[line.key] : undefined}
          lookup={lookup}
          onClose={() => setEditing(null)}
          actions={actions}
          onDirty={onDirty}
        />
      ) : null}
    </>
  );
}

/** The quantity the recipe suggests at this pax, when the line comes from the recipe. */
function suggestedFor(l: Line, basePax: number, pax: number): number | null {
  return l.baseQuantity === null ? null : scaleQuantity(l.baseQuantity, basePax, pax);
}

const Row = memo(function Row({
  line: l,
  index,
  unit,
  baseUnit,
  suggested,
  status,
  problem,
  onOpen,
}: {
  line: Line;
  index: number;
  unit: string;
  /** The unit of the recipe quantity, which the suggestion is in. */
  baseUnit: string;
  suggested: number | null;
  status: RowStatus;
  problem: string | undefined;
  onOpen: (key: number) => void;
}) {
  const s = STATUS[status];
  const quantity =
    l.quantity === null ? r.table.noQuantity : `${formatQuantity(l.quantity)} ${unit}`.trim();
  const suggestion =
    l.isManual && suggested !== null && (suggested !== l.quantity || l.baseUnitId !== l.unitId)
      ? r.table.suggested(`${formatQuantity(suggested)} ${baseUnit}`.trim())
      : null;
  return (
    // No content-visibility here: WebKit painted skipped rows blank after a scroll (14 Dec 2026).
    <li>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => onOpen(l.key)}
        className="grid min-h-14 w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-2 py-2 text-left transition-colors hover:bg-surface-sunken md:grid-cols-[2rem_minmax(0,1fr)_minmax(0,12rem)_8rem_9rem]"
      >
        <span className="tabular row-span-2 self-start pt-0.5 text-sm text-text-muted md:row-span-1 md:self-center md:pt-0">
          {/* One hidden label, so the row reads "Ingredient 3: …" (spaces creep in between parts). */}
          <span className="sr-only">{r.table.rowLabel(index + 1)}</span>
          <span aria-hidden>{index + 1}</span>
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="break-words font-semibold">
            {l.ingredientName.trim() || r.table.unnamed}
          </span>
          {l.miseEnPlace ? (
            <span className="line-clamp-2 text-sm text-text-muted md:hidden">{l.miseEnPlace}</span>
          ) : null}
          {l.request !== null && l.ingredientId === null ? (
            <Badge
              tone={l.request.status === 'rejected' ? 'danger' : 'warning'}
              className="mt-1 self-start"
            >
              {l.request.status === 'rejected' ? r.rejected : r.requested}
            </Badge>
          ) : null}
        </span>
        <span className="hidden text-sm text-text-muted md:line-clamp-2">
          {l.miseEnPlace ?? ''}
        </span>
        <span className="tabular flex flex-col items-end text-right">
          <span className="font-semibold">{quantity}</span>
          {/* On a laptop under the quantity; on a phone it joins the line below, so the name keeps its width. */}
          {suggestion ? (
            <span className="hidden text-xs text-text-muted md:block">{suggestion}</span>
          ) : null}
        </span>
        <span className="col-start-2 col-end-4 flex flex-wrap items-center gap-x-1 text-xs md:col-auto">
          <span className={`inline-flex items-center gap-1 font-semibold ${s.tone}`}>
            {s.icon}
            {status === 'problem' && problem ? problem : s.label}
          </span>
          {suggestion ? <span className="text-text-muted md:hidden">· {suggestion}</span> : null}
        </span>
      </button>
    </li>
  );
});

interface Draft {
  name: string;
  quantity: string;
  unitId: string;
  mise: string;
  manual: boolean;
}

const toText = (n: number | null) => (n === null ? '' : String(n));

/** The editor for one line: nothing changes on the sheet until Save. */
function LineEditor({
  line,
  index,
  count,
  basePax,
  pax,
  unitOptions,
  problem,
  lookup,
  onClose,
  actions,
  onDirty,
}: {
  line: Line | undefined;
  index: number;
  count: number;
  basePax: number;
  pax: number;
  unitOptions: { value: string; label: string }[];
  problem: Record<string, string> | undefined;
  lookup: (name: string) => { defaultUnitId: string } | undefined;
  onClose: () => void;
  actions: TableActions;
  onDirty: (dirty: boolean) => void;
}) {
  // The line as the editor opened it: a save answer arriving meanwhile does not move it.
  const [start] = useState<Draft>(() => ({
    name: line?.ingredientName ?? '',
    quantity: toText(line?.quantity ?? null),
    unitId: line?.unitId ?? '',
    mise: line?.miseEnPlace ?? '',
    manual: line?.isManual ?? true,
  }));
  const [draft, setDraft] = useState<Draft>(start);
  const [errors, setErrors] = useState<Record<string, string>>(problem ?? {});
  const [asking, setAsking] = useState<'discard' | 'remove' | null>(null);
  const changed =
    draft.name !== start.name ||
    draft.quantity !== start.quantity ||
    draft.unitId !== start.unitId ||
    draft.mise !== start.mise ||
    draft.manual !== start.manual;
  useEffect(() => {
    onDirty(changed);
  }, [changed, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  const suggested = line ? suggestedFor(line, basePax, pax) : null;
  const usingSuggested = !draft.manual && suggested !== null;
  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[ERROR_KEY[k] ?? k];
      return next;
    });
  };
  const close = () => (changed ? setAsking('discard') : onClose());

  function save() {
    const name = draft.name.trim();
    const quantity = draft.quantity.trim() === '' ? null : Number(draft.quantity);
    const found: Record<string, string> = {};
    if (!name) found.ingredientName = r.table.nameNeeded;
    if (quantity !== null && !(quantity >= 0.001 && quantity <= 999_999))
      found.quantity = r.limits.quantity;
    else if (quantity !== null && !draft.unitId) found.unitId = r.limits.unit;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const full = {
      name,
      quantity,
      unitId: draft.unitId || null,
      mise: draft.mise.trim() || null,
      manual: draft.manual,
    };
    if (!line) actions.save(null, full);
    else if (changed)
      actions.save(line.key, {
        ...(draft.name !== start.name ? { name: full.name } : {}),
        ...(draft.quantity !== start.quantity ? { quantity: full.quantity } : {}),
        ...(draft.unitId !== start.unitId ? { unitId: full.unitId } : {}),
        ...(draft.mise !== start.mise ? { mise: full.mise } : {}),
        ...(draft.manual !== start.manual ? { manual: full.manual } : {}),
      });
    onClose();
  }

  const title = line ? r.table.editTitle(index + 1) : r.table.newTitle;
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : close())} title={title}>
      {asking === 'discard' ? (
        <Confirm
          text={r.table.discardAsk}
          yes={r.table.discard}
          no={r.table.keepEditing}
          onYes={onClose}
          onNo={() => setAsking(null)}
        />
      ) : asking === 'remove' && line ? (
        <Confirm
          text={r.table.removeAsk(line.ingredientName.trim() || r.table.unnamed)}
          yes={r.table.removeYes}
          no={r.table.keep}
          onYes={() => {
            actions.remove(line.key);
            onClose();
          }}
          onNo={() => setAsking(null)}
        />
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <TextField
            label={r.table.ingredient}
            list="ingredient-names"
            autoComplete="off"
            autoFocus={!line}
            maxLength={120}
            value={draft.name}
            onChange={(e) => {
              const unit = lookup(e.target.value)?.defaultUnitId;
              set({ name: e.target.value, ...(unit && !draft.unitId ? { unitId: unit } : {}) });
            }}
            description={draft.name.trim() && !lookup(draft.name) ? r.ingredientHint : undefined}
            error={errors.ingredientName}
          />
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label={r.quantity}
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={draft.quantity}
              onChange={(e) => set({ quantity: e.target.value, manual: true })}
              error={errors.quantity}
            />
            <SelectField
              label={r.unit}
              value={draft.unitId}
              onChange={(e) => set({ unitId: e.target.value, manual: true })}
              options={unitOptions}
              error={errors.unitId}
            />
          </div>
          {suggested !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-sunken px-3 py-2 text-sm">
              <span>
                {usingSuggested
                  ? r.table.usingSuggested(pax)
                  : r.table.suggestedFor(
                      pax,
                      `${formatQuantity(suggested)} ${unitLabel(unitOptions, line?.baseUnitId ?? line?.unitId ?? null)}`.trim(),
                    )}
              </span>
              {usingSuggested ? null : (
                <Button
                  variant="ghost"
                  onClick={() =>
                    set({
                      quantity: String(suggested),
                      unitId: line?.baseUnitId ?? line?.unitId ?? draft.unitId,
                      manual: false,
                    })
                  }
                >
                  {r.table.useSuggested}
                </Button>
              )}
            </div>
          ) : null}
          <TextField
            label={r.mise}
            maxLength={200}
            value={draft.mise}
            onChange={(e) => set({ mise: e.target.value })}
            error={errors.miseEnPlace}
          />
          <div className="flex gap-2">
            <Button variant="secondary" wide onClick={close}>
              {r.table.cancel}
            </Button>
            <Button type="submit" wide>
              {r.table.save}
            </Button>
          </div>
          {line ? (
            <div className="flex flex-wrap items-center gap-1 border-t border-border pt-3">
              <Button
                variant="ghost"
                disabled={index === 0}
                onClick={() => actions.move(index, -1)}
              >
                <ArrowUp aria-hidden className="size-4" />
                {r.table.up}
              </Button>
              <Button
                variant="ghost"
                disabled={index >= count - 1}
                onClick={() => actions.move(index, 1)}
              >
                <ArrowDown aria-hidden className="size-4" />
                {r.table.down}
              </Button>
              <Button
                variant="ghost"
                className="ml-auto text-danger"
                onClick={() => setAsking('remove')}
                aria-label={r.remove(index + 1)}
              >
                <Trash2 aria-hidden className="size-4" />
                {r.table.removeShort}
              </Button>
            </div>
          ) : null}
        </form>
      )}
    </Sheet>
  );
}

/** The server's name for each field, which its refusals use. */
const ERROR_KEY: Record<string, string> = { name: 'ingredientName', mise: 'miseEnPlace' };

const unitLabel = (options: { value: string; label: string }[], id: string | null) =>
  options.find((o) => o.value === id)?.label ?? '';

function Confirm({
  text,
  yes,
  no,
  onYes,
  onNo,
}: {
  text: string;
  yes: string;
  no: string;
  onYes: () => void;
  onNo: () => void;
}) {
  const question = useId();
  return (
    <div className="flex flex-col gap-4">
      <p id={question}>{text}</p>
      <div className="flex gap-2">
        {/* Focus goes to the safe answer, which reads the question out. */}
        <Button variant="secondary" wide onClick={onNo} autoFocus aria-describedby={question}>
          {no}
        </Button>
        <Button variant="danger" wide onClick={onYes}>
          {yes}
        </Button>
      </div>
    </div>
  );
}
