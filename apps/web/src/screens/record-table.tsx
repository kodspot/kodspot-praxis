// The ingredient table of a record (Kishan, 13 Dec 2026): one compact row per ingredient, and an
// editor that opens on a tap with an explicit Save. Each row says whether its change is saved.
// The editor only hands a finished line to the record's own save; nothing here talks to the server.
import {
  formatQuantity,
  formatRupees,
  lineCost,
  perPortionPaise,
  RATE_SOURCES,
  roundPack,
  rupeesToPaise,
  scaleQuantity,
  sheetCost,
  type CostLine,
  type CostUnit,
  type LineCost,
} from '@praxis/shared';
import { Badge, Button, Sheet, SelectField, Switch, TextField } from '@praxis/ui';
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
import { memo, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { r } from '../messages-records.ts';
import {
  rowStatus,
  type Line,
  type LineRate,
  type RowStatus,
  type SaveState,
} from './record-lines.ts';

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
  rate?: LineRate | null;
  unpriced?: boolean;
}

/** A catalogue ingredient as the editor needs it: its default unit and the college's rate. */
export interface Known {
  defaultUnitId: string;
  rate: { pricePaise: number; quantity: number; unitId: string } | null;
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
  dimension: string;
  toBaseFactor: number;
}

/** A line as the costing reads it. */
export const costLine = (l: Pick<Line, 'quantity' | 'unitId' | 'rate' | 'unpriced'>): CostLine => ({
  quantity: l.quantity,
  unitId: l.unitId,
  rate: l.rate && {
    pricePaise: l.rate.pricePaise,
    quantity: l.rate.quantity,
    unitId: l.rate.unitId,
  },
  unpriced: l.unpriced,
});

/** What a row shows for its cost, and how loudly. */
export function amountOf(cost: LineCost): { text: string; tone: string } {
  switch (cost.kind) {
    case 'costed':
      return { text: formatRupees(cost.paise), tone: 'text-text' };
    case 'unpriced':
      return { text: r.costing.noPrice, tone: 'text-text-muted' };
    case 'no_rate':
      return { text: r.costing.noRate, tone: 'text-warning' };
    case 'unit_mismatch':
      return { text: r.costing.mismatch, tone: 'text-warning' };
    case 'too_much':
      return { text: r.costing.tooMuchShort, tone: 'text-danger' };
    default:
      return { text: r.costing.noQuantity, tone: 'text-text-muted' };
  }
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
  activity = false,
}: {
  lines: Line[];
  lineErrors: Record<number, Record<string, string>>;
  /** A pax change waits for the server. */
  paxWaiting: boolean;
  sheet: SaveState;
  units: Unit[];
  unitOptions: { value: string; label: string }[];
  datalist: ReactNode;
  /** The catalogue ingredient a typed name is, if any. */
  lookup: (name: string) => Known | undefined;
  basePax: number;
  pax: number;
  max: number;
  actions: TableActions;
  /** Whether the open editor holds changes not saved yet: leaving the record asks first. */
  onDirty: (dirty: boolean) => void;
  /** An activity's materials (ADR-0028): named so, never costed. */
  activity?: boolean;
}) {
  // The row being edited, by key; 'new' for a line not added yet.
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const codeOf = (id: string | null) => units.find((u) => u.id === id)?.code ?? '';
  const costUnits = useMemo(() => new Map<string, CostUnit>(units.map((u) => [u.id, u])), [units]);
  // Each line costed once per change of the lines, for its row and the summary: a save or a pax
  // tap redraws sixty rows on a slow phone (found 14 Dec 2026, CI's 200 ms check).
  const lineCosts = useMemo(
    () => lines.map((l) => lineCost(costLine(l), costUnits)),
    [lines, costUnits],
  );
  const amounts = useMemo(
    () => lineCosts.map((cost) => (activity ? { text: '', tone: '' } : amountOf(cost))),
    [lineCosts, activity],
  );
  const costs = useMemo(
    () =>
      lines.map((l, i) => {
        const c = lineCosts[i];
        return {
          name: l.ingredientName,
          paise: c?.kind === 'costed' ? c.paise : null,
          unpriced: l.unpriced,
        };
      }),
    [lines, lineCosts],
  );
  const index = typeof editing === 'number' ? lines.findIndex((l) => l.key === editing) : -1;
  const line = index >= 0 ? lines[index] : undefined;

  return (
    <>
      {datalist}
      {lines.length === 0 ? (
        <p className="text-text-muted">{activity ? r.activity.noLines : r.noLines}</p>
      ) : null}
      {lines.length > 0 ? (
        <div className="-mx-2 flex flex-col">
          <div
            aria-hidden
            className="hidden grid-cols-[2rem_minmax(0,1fr)_minmax(0,11rem)_7rem_7rem_9rem] gap-3 px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-text-muted md:grid"
          >
            <span>#</span>
            <span>{activity ? r.activity.material : r.table.ingredient}</span>
            <span>{activity ? '' : r.mise}</span>
            <span className="text-right">{r.quantity}</span>
            <span className="text-right">{activity ? '' : r.costing.amount}</span>
            <span>{r.table.state}</span>
          </div>
          <ol className="flex flex-col divide-y divide-border border-y border-border">
            {lines.map((l, i) => {
              const amount = amounts[i] ?? { text: '', tone: '' };
              return (
                <Row
                  key={l.key}
                  line={l}
                  index={i}
                  amount={amount.text}
                  amountTone={amount.tone}
                  unit={codeOf(l.unitId)}
                  baseUnit={codeOf(l.baseUnitId)}
                  suggested={suggestedFor(l, basePax, pax)}
                  status={rowStatus(l, sheet, lineErrors[l.key] !== undefined, paxWaiting)}
                  problem={Object.values(lineErrors[l.key] ?? {})[0]}
                  onOpen={setEditing}
                  activity={activity}
                />
              );
            })}
          </ol>
        </div>
      ) : null}
      {lines.length > 0 && !activity ? <CostSummary items={costs} pax={pax} /> : null}
      <Button variant="secondary" onClick={() => setEditing('new')} disabled={lines.length >= max}>
        <Plus aria-hidden className="size-4" />
        {activity ? r.activity.add : r.add}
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
          units={units}
          costUnits={costUnits}
          problem={line ? lineErrors[line.key] : undefined}
          lookup={lookup}
          onClose={() => setEditing(null)}
          actions={actions}
          onDirty={onDirty}
          activity={activity}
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
  amount,
  amountTone,
  unit,
  baseUnit,
  suggested,
  status,
  problem,
  onOpen,
  activity,
}: {
  activity: boolean;
  line: Line;
  index: number;
  amount: string;
  amountTone: string;
  unit: string;
  /** The unit of the recipe quantity, which the suggestion is in. */
  baseUnit: string;
  suggested: number | null;
  status: RowStatus;
  problem: string | undefined;
  onOpen: (key: number) => void;
}) {
  const t = activity ? { ...r.table, ...r.activity.table } : r.table;
  const s = STATUS[status];
  const quantity =
    l.quantity === null ? t.noQuantity : `${formatQuantity(l.quantity)} ${unit}`.trim();
  const suggestion =
    l.isManual && suggested !== null && (suggested !== l.quantity || l.baseUnitId !== l.unitId)
      ? t.suggested(`${formatQuantity(suggested)} ${baseUnit}`.trim())
      : null;
  return (
    // No content-visibility here: WebKit painted skipped rows blank after a scroll (14 Dec 2026).
    <li>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => onOpen(l.key)}
        className="grid min-h-14 w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-2 py-2 text-left transition-colors hover:bg-surface-sunken md:grid-cols-[2rem_minmax(0,1fr)_minmax(0,11rem)_7rem_7rem_9rem]"
      >
        <span className="tabular row-span-2 self-start pt-0.5 text-sm text-text-muted md:row-span-1 md:self-center md:pt-0">
          {/* One hidden label, so the row reads "Ingredient 3: …" (spaces creep in between parts). */}
          <span className="sr-only">{t.rowLabel(index + 1)}</span>
          <span aria-hidden>{index + 1}</span>
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="break-words font-semibold">{l.ingredientName.trim() || t.unnamed}</span>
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
          {/* On a phone the amount sits under the quantity; on a laptop it has its own column. */}
          <span className={`text-sm md:hidden ${amountTone}`}>{amount}</span>
        </span>
        <span className={`tabular hidden text-right text-sm font-semibold md:block ${amountTone}`}>
          {amount}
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

/**
 * The sheet's cost (Phase 15b): the sum of the lines' rounded amounts, the cost of one portion at
 * the sheet's pax, and plainly whether anything is missing. No formula beyond that until the
 * college gives one.
 */
export function CostSummary({
  items,
  pax,
}: {
  /** Each line's name, amount (null when it cannot be costed) and whether it needs no price. */
  items: { name: string; paise: number | null; unpriced: boolean }[];
  pax: number;
}) {
  let total = 0;
  let unpriced = 0;
  const missing: string[] = [];
  for (const i of items) {
    if (i.paise !== null) total += i.paise;
    else if (i.unpriced) unpriced += 1;
    else missing.push(i.name.trim() || r.table.unnamed);
  }
  const portion = perPortionPaise(total, pax);
  return (
    <section
      aria-label={r.costing.title}
      className="flex flex-col gap-2 rounded-md bg-surface-sunken px-4 py-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-semibold">{r.costing.total}</span>
        <span className="tabular font-display text-2xl font-semibold">{formatRupees(total)}</span>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm text-text-muted">
        <span>{r.costing.perPortion(pax)}</span>
        <span className="tabular font-semibold text-text">
          {portion === null ? '–' : formatRupees(portion)}
        </span>
      </div>
      {missing.length > 0 ? (
        <p className="flex items-start gap-1.5 text-sm font-semibold text-warning">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {r.costing.incomplete(missing)}
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-sm font-semibold text-success">
          <Check aria-hidden className="size-4" />
          {r.costing.complete(unpriced)}
        </p>
      )}
    </section>
  );
}

/** The editor's lines as the summary reads them: costed here, with the shared function. */
export function costItems(
  lines: Pick<Line, 'ingredientName' | 'quantity' | 'unitId' | 'rate' | 'unpriced'>[],
  units: ReadonlyMap<string, CostUnit>,
) {
  const cost = sheetCost(lines.map(costLine), units);
  return lines.map((l, i) => {
    const c = cost.lines[i];
    return {
      name: l.ingredientName,
      paise: c?.kind === 'costed' ? c.paise : null,
      unpriced: l.unpriced,
    };
  });
}

interface Draft {
  name: string;
  quantity: string;
  unitId: string;
  mise: string;
  manual: boolean;
  /** The rate as typed: rupees, pack size and unit, and where it came from. */
  price: string;
  pack: string;
  packUnitId: string;
  source: string;
  unpriced: boolean;
}

const rateDraft = (rate: { pricePaise: number; quantity: number; unitId: string } | null) => ({
  price: rate ? String(rate.pricePaise / 100) : '',
  pack: rate ? String(rate.quantity) : '',
  packUnitId: rate?.unitId ?? '',
});

const toText = (n: number | null) => (n === null ? '' : String(n));

/** The editor for one line: nothing changes on the sheet until Save. */
function LineEditor({
  line,
  index,
  count,
  basePax,
  pax,
  unitOptions,
  units,
  costUnits,
  problem,
  lookup,
  onClose,
  actions,
  onDirty,
  activity,
}: {
  activity: boolean;
  line: Line | undefined;
  index: number;
  count: number;
  basePax: number;
  pax: number;
  unitOptions: { value: string; label: string }[];
  units: Unit[];
  costUnits: ReadonlyMap<string, CostUnit>;
  problem: Record<string, string> | undefined;
  lookup: (name: string) => Known | undefined;
  onClose: () => void;
  actions: TableActions;
  onDirty: (dirty: boolean) => void;
}) {
  const t = activity ? { ...r.table, ...r.activity.table } : r.table;
  // The line as the editor opened it: a save answer arriving meanwhile does not move it.
  const [start] = useState<Draft>(() => ({
    name: line?.ingredientName ?? '',
    quantity: toText(line?.quantity ?? null),
    unitId: line?.unitId ?? '',
    mise: line?.miseEnPlace ?? '',
    manual: line?.isManual ?? true,
    ...rateDraft(line?.rate ?? null),
    source: line?.rate?.source ?? '',
    unpriced: line?.unpriced ?? false,
  }));
  const [draft, setDraft] = useState<Draft>(start);
  // The server names a refused rate `rate`: it shows against the price.
  const [errors, setErrors] = useState<Record<string, string>>(() =>
    problem ? { ...problem, ...(problem.rate ? { price: problem.rate } : {}) } : {},
  );
  const [asking, setAsking] = useState<'discard' | 'remove' | null>(null);
  const changed =
    draft.name !== start.name ||
    draft.quantity !== start.quantity ||
    draft.unitId !== start.unitId ||
    draft.mise !== start.mise ||
    draft.manual !== start.manual ||
    rateChanged(draft, start) ||
    draft.unpriced !== start.unpriced;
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
    if (!name) found.ingredientName = t.nameNeeded;
    if (quantity !== null && !(quantity >= 0.001 && quantity <= 999_999))
      found.quantity = r.limits.quantity;
    else if (quantity !== null && !draft.unitId) found.unitId = r.limits.unit;
    // An activity's materials are never costed: no rate is read or sent (ADR-0028).
    const rate = activity ? null : readRate(draft, found);
    // The same limit the server keeps: more than ₹1 crore on one line is a slip.
    const cost = lineCost(
      { quantity, unitId: draft.unitId || null, rate, unpriced: draft.unpriced },
      costUnits,
    );
    if (!activity && cost.kind === 'too_much') found.price = r.costing.tooMuch;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const full = {
      name,
      quantity,
      unitId: draft.unitId || null,
      mise: draft.mise.trim() || null,
      manual: draft.manual,
      rate,
      unpriced: draft.unpriced,
    };
    if (!line) actions.save(null, full);
    else if (changed)
      actions.save(line.key, {
        ...(draft.name !== start.name ? { name: full.name } : {}),
        ...(draft.quantity !== start.quantity ? { quantity: full.quantity } : {}),
        ...(draft.unitId !== start.unitId ? { unitId: full.unitId } : {}),
        ...(draft.mise !== start.mise ? { mise: full.mise } : {}),
        ...(draft.manual !== start.manual ? { manual: full.manual } : {}),
        ...(rateChanged(draft, start) ? { rate: full.rate } : {}),
        ...(draft.unpriced !== start.unpriced ? { unpriced: full.unpriced } : {}),
      });
    onClose();
  }

  const title = line ? t.editTitle(index + 1) : t.newTitle;
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : close())} title={title}>
      {asking === 'discard' ? (
        <Confirm
          text={t.discardAsk}
          yes={t.discard}
          no={t.keepEditing}
          onYes={onClose}
          onNo={() => setAsking(null)}
        />
      ) : asking === 'remove' && line ? (
        <Confirm
          text={t.removeAsk(line.ingredientName.trim() || t.unnamed)}
          yes={t.removeYes}
          no={t.keep}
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
            label={activity ? r.activity.material : t.ingredient}
            list="ingredient-names"
            autoComplete="off"
            autoFocus={!line}
            maxLength={120}
            value={draft.name}
            onChange={(e) => {
              const known = lookup(e.target.value);
              set({
                name: e.target.value,
                ...(known && !draft.unitId ? { unitId: known.defaultUnitId } : {}),
                ...(known?.rate && ((!draft.price && !draft.pack) || draft.source === 'college')
                  ? { ...rateDraft(known.rate), source: 'college' }
                  : draft.source === 'college'
                    ? { ...rateDraft(null), source: '' }
                    : {}),
              });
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
                  ? t.usingSuggested(pax)
                  : t.suggestedFor(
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
                  {t.useSuggested}
                </Button>
              )}
            </div>
          ) : null}
          {activity ? null : (
            <TextField
              label={r.mise}
              maxLength={200}
              value={draft.mise}
              onChange={(e) => set({ mise: e.target.value })}
              error={errors.miseEnPlace}
            />
          )}
          {activity ? null : (
            <RateFields
              draft={draft}
              set={set}
              errors={errors}
              units={units}
              costUnits={costUnits}
              college={lookup(draft.name)?.rate ?? null}
            />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" wide onClick={close}>
              {t.cancel}
            </Button>
            <Button type="submit" wide>
              {t.save}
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
                {t.up}
              </Button>
              <Button
                variant="ghost"
                disabled={index >= count - 1}
                onClick={() => actions.move(index, 1)}
              >
                <ArrowDown aria-hidden className="size-4" />
                {t.down}
              </Button>
              <Button
                variant="ghost"
                className="ml-auto text-danger"
                onClick={() => setAsking('remove')}
                aria-label={r.remove(index + 1)}
              >
                <Trash2 aria-hidden className="size-4" />
                {t.removeShort}
              </Button>
            </div>
          ) : null}
        </form>
      )}
    </Sheet>
  );
}

/** Whether the typed rate differs from the one the editor opened with. */
const rateChanged = (a: Draft, b: Draft) =>
  a.price !== b.price ||
  a.pack !== b.pack ||
  a.packUnitId !== b.packUnitId ||
  a.source !== b.source;

/** The typed rate, checked: null when nothing is typed; problems go into `found`. */
function readRate(d: Draft, found: Record<string, string>): LineRate | null {
  if (!d.price.trim() && !d.pack.trim() && !d.packUnitId) return null;
  const pricePaise = rupeesToPaise(d.price);
  const quantity = roundPack(Number(d.pack));
  if (pricePaise === null) found.price = r.costing.priceNeeded;
  if (!(quantity >= 0.001 && quantity <= 999_999)) found.pack = r.limits.quantity;
  if (!d.packUnitId) found.packUnitId = r.limits.unit;
  if (pricePaise === null || found.pack || !d.packUnitId) return null;
  return { pricePaise, quantity, unitId: d.packUnitId, source: d.source || 'market' };
}

/**
 * The line's rate: rupees for a pack, where it came from, the college's rate one tap away, and
 * the amount as it will be saved, with how it was worked out.
 */
function RateFields({
  draft,
  set,
  errors,
  units,
  costUnits,
  college,
}: {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  errors: Record<string, string>;
  units: Unit[];
  costUnits: ReadonlyMap<string, CostUnit>;
  college: { pricePaise: number; quantity: number; unitId: string } | null;
}) {
  const code = (id: string) => units.find((u) => u.id === id)?.code ?? '';
  // A rate is given in a unit of the same kind as the line's: a price per kg for grams.
  const kind = units.find((u) => u.id === draft.unitId)?.dimension;
  const options = [
    { value: '', label: r.noUnit },
    ...units
      .filter((u) => !kind || u.dimension === kind)
      .map((u) => ({ value: u.id, label: u.code })),
  ];
  const quantity = draft.quantity.trim() === '' ? null : Number(draft.quantity);
  const pricePaise = rupeesToPaise(draft.price);
  const pack = roundPack(Number(draft.pack));
  const rate =
    pricePaise !== null && pack > 0 && draft.packUnitId
      ? { pricePaise, quantity: pack, unitId: draft.packUnitId }
      : null;
  const cost = lineCost(
    { quantity, unitId: draft.unitId || null, rate, unpriced: draft.unpriced },
    costUnits,
  );
  const sameAsCollege =
    college !== null &&
    rate !== null &&
    college.pricePaise === rate.pricePaise &&
    college.quantity === rate.quantity &&
    college.unitId === rate.unitId;
  // Typing a rate makes it the student's own: a rate copied from the college stops being one.
  const typed = (patch: Partial<Draft>) =>
    set({ ...patch, ...(draft.source === 'college' || !draft.source ? { source: 'market' } : {}) });
  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-semibold">{r.costing.rate}</legend>
      {/* On a phone the price has its own row, so the pack unit is not cut short (acceptance, 14 Dec 2026). */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <TextField
          className="col-span-2 sm:col-span-1"
          label={r.costing.price}
          inputMode="decimal"
          autoComplete="off"
          value={draft.price}
          onChange={(e) => typed({ price: e.target.value })}
          error={errors.price}
          disabled={draft.unpriced}
        />
        <TextField
          label={r.costing.forPack}
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={draft.pack}
          onChange={(e) => typed({ pack: e.target.value })}
          error={errors.pack}
          disabled={draft.unpriced}
        />
        <SelectField
          label={r.costing.packUnit}
          value={draft.packUnitId}
          onChange={(e) => typed({ packUnitId: e.target.value })}
          options={options}
          error={errors.packUnitId}
          disabled={draft.unpriced}
        />
      </div>
      <div role="radiogroup" aria-label={r.costing.source} className="flex flex-wrap gap-1.5">
        {RATE_SOURCES.map((source) => (
          <button
            key={source}
            type="button"
            role="radio"
            aria-checked={draft.source === source}
            disabled={draft.unpriced || (source === 'college' && !sameAsCollege)}
            onClick={() => set({ source })}
            className={`min-h-9 rounded-pill border px-3 text-sm font-semibold transition-colors disabled:opacity-50 ${
              draft.source === source
                ? 'border-accent bg-accent-soft text-accent-ink'
                : 'border-border bg-surface-raised text-text'
            }`}
          >
            {r.costing.sources[source]}
          </button>
        ))}
      </div>
      {college && !sameAsCollege && !draft.unpriced ? (
        <Button
          variant="ghost"
          className="self-start"
          onClick={() => set({ ...rateDraft(college), source: 'college' })}
        >
          {r.costing.useCollege(
            `${formatRupees(college.pricePaise)} ${r.costing.per} ${formatQuantity(college.quantity)} ${code(college.unitId)}`,
          )}
        </Button>
      ) : null}
      <Switch
        label={r.costing.unpriced}
        checked={draft.unpriced}
        onCheckedChange={(unpriced) => set({ unpriced })}
      />
      <div aria-live="polite" className="rounded-md bg-surface-sunken px-3 py-2 text-sm">
        {cost.kind === 'costed' && rate ? (
          <>
            <span className="tabular font-display text-lg font-semibold">
              {formatRupees(cost.paise)}
            </span>
            <span className="block text-text-muted">
              {r.costing.working(
                `${formatQuantity(quantity ?? 0)} ${code(draft.unitId)}`,
                `${formatQuantity(rate.quantity)} ${code(rate.unitId)}`,
                formatRupees(rate.pricePaise),
              )}
            </span>
          </>
        ) : (
          <span className="text-text-muted">{r.costing.why[cost.kind]}</span>
        )}
      </div>
    </fieldset>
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
