// Functions as a store sees them (Phase 23e, Phase 24; Kishan, 24 Dec 2026): the permitted
// functions near in time, about what each needs against what this store has, and what the store
// gives out for one and takes back. Never the customer or the team.
import { Badge, Button, SelectField, Sheet, TextField } from '@praxis/ui';
import { fromMilli, milli, showQuantity } from '@praxis/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { fr } from '../messages-function-records.ts';
import type { Unit } from './stores.tsx';

const s = fr.stores;

interface StoreLine {
  ingredientId: string;
  name: string;
  dimension: string;
  need: string | null;
  inStock: string | null;
  out: string;
  short: boolean;
}
interface Coming {
  id: string;
  on: string;
  startTime: string | null;
  place: string | null;
  nature: string;
  pax: number | null;
  held: boolean;
  open: boolean;
  menu: string[];
  lines: StoreLine[];
  notEstimated: string[];
}
interface Stocked {
  ingredientId: string;
  name: string;
  dimension: string;
  quantity: string;
}
interface Row {
  key: number;
  ingredientId: string;
  quantity: string;
  unitId: string;
  /** Said under the row: what is out, or what the store has. */
  hint: string;
}

/** A quantity in the base unit as a person would type it: 1500 g is 1.5 kg. */
const typed = (base: bigint, dimension: string, units: Unit[]) => {
  const fitting = units.filter((u) => u.dimension === dimension);
  const big = fitting.find((u) => u.toBaseFactor === 1000);
  const one = fitting.find((u) => u.toBaseFactor === 1);
  const unit = base >= 1_000_000n && big ? big : (one ?? fitting[0]);
  if (!unit) return { quantity: '', unitId: '' };
  return {
    quantity: String(Number(fromMilli(base)) / unit.toBaseFactor),
    unitId: unit.id,
  };
};

function IssueSheet({
  storeId,
  kind,
  fn,
  items,
  units,
  onClose,
  onSaved,
}: {
  storeId: string;
  kind: 'issued' | 'returned';
  fn: Coming;
  items: Stocked[];
  units: Unit[];
  onClose: () => void;
  onSaved: (lines: number) => Promise<void>;
}) {
  const action = useAction();
  const [rows, setRows] = useState<Row[]>(() =>
    fn.lines
      .filter((l) => (kind === 'issued' ? l.need !== null : milli(l.out) > 0n))
      .map((l, key) => {
        const left = milli(l.need ?? '0') - milli(l.out);
        return {
          key,
          ingredientId: l.ingredientId,
          // Giving out: what is still to give. Taking back: typed by hand.
          ...(kind === 'issued' && left > 0n
            ? typed(left, l.dimension, units)
            : { quantity: '', unitId: typed(1n, l.dimension, units).unitId }),
          hint:
            kind === 'issued'
              ? s.has(showQuantity(milli(l.inStock ?? '0'), l.dimension))
              : s.stillOut(showQuantity(milli(l.out), l.dimension)),
        };
      }),
  );
  const [next, setNext] = useState(1000);
  // Made when the sheet opens: Save pressed again after a lost answer records nothing more (A6).
  const [clientId] = useState(() => crypto.randomUUID());
  const change = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const itemOf = (id: string) =>
    items.find((i) => i.ingredientId === id) ?? fn.lines.find((l) => l.ingredientId === id);
  // Only the lines with a quantity are sent; their place in what is sent finds their error. One
  // typed that is not a number (1,500) stops the sheet, never quietly dropped (audit A72).
  const unreadable = (r: Row) => r.quantity.trim() !== '' && !(Number(r.quantity) >= 0);
  const sent = rows.filter((r) => r.ingredientId && r.unitId && Number(r.quantity) > 0);
  const title = (kind === 'issued' ? s.giveTitle : s.backTitle)(fn.nature, dateLabel(fn.on));
  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={title}
      description={kind === 'issued' ? s.giveLead : s.backLead}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await apiJson(`/api/stores/${storeId}/issues`, 'POST', {
              functionId: fn.id,
              kind,
              clientId,
              lines: sent.map((r) => ({
                ingredientId: r.ingredientId,
                quantity: Number(r.quantity),
                unitId: r.unitId,
              })),
            });
            await onSaved(sent.length);
          });
        }}
      >
        <Problem>{action.error}</Problem>
        <ol className="flex flex-col divide-y divide-border">
          {rows.map((r) => {
            const item = itemOf(r.ingredientId);
            const at = sent.indexOf(r);
            const chosen = rows.map((x) => x.ingredientId);
            return (
              <li key={r.key} className="flex flex-wrap items-end gap-2 py-3">
                {r.key < 1000 ? (
                  <span className="min-w-40 flex-1 self-center">
                    <span className="block font-medium">{item?.name}</span>
                    <span className="block text-xs text-text-muted">{r.hint}</span>
                  </span>
                ) : (
                  <SelectField
                    className="min-w-40 flex-1"
                    label={s.ingredient}
                    value={r.ingredientId}
                    onChange={(e) => {
                      const picked = items.find((i) => i.ingredientId === e.target.value);
                      change(r.key, {
                        ingredientId: e.target.value,
                        unitId: picked ? typed(1n, picked.dimension, units).unitId : '',
                      });
                    }}
                    options={[
                      { value: '', label: s.choose },
                      ...items
                        .filter(
                          (i) =>
                            i.ingredientId === r.ingredientId || !chosen.includes(i.ingredientId),
                        )
                        .map((i) => ({ value: i.ingredientId, label: i.name })),
                    ]}
                    error={at === -1 ? undefined : action.issues[`lines.${at}.ingredientId`]}
                  />
                )}
                <TextField
                  className="w-28"
                  label={
                    <>
                      {s.quantity}
                      <span className="sr-only">: {item?.name}</span>
                    </>
                  }
                  inputMode="decimal"
                  value={r.quantity}
                  onChange={(e) => change(r.key, { quantity: e.target.value })}
                  error={
                    unreadable(r)
                      ? s.notANumber
                      : at === -1
                        ? undefined
                        : action.issues[`lines.${at}.quantity`]
                  }
                />
                <SelectField
                  className="w-28"
                  label={s.unit}
                  value={r.unitId}
                  onChange={(e) => change(r.key, { unitId: e.target.value })}
                  options={units
                    .filter((u) => u.dimension === item?.dimension)
                    .map((u) => ({ value: u.id, label: u.code }))}
                  error={at === -1 ? undefined : action.issues[`lines.${at}.unitId`]}
                />
              </li>
            );
          })}
        </ol>
        {kind === 'issued' ? (
          <div>
            <Button
              variant="secondary"
              disabled={rows.length >= 100}
              onClick={() => {
                setRows((all) => [
                  ...all,
                  { key: next, ingredientId: '', quantity: '', unitId: '', hint: '' },
                ]);
                setNext((n) => n + 1);
              }}
            >
              {s.another}
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            loading={action.busy}
            disabled={sent.length === 0 || rows.some(unreadable)}
          >
            {s.save}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {s.cancel}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** For a store: the functions near in time, what they need and what it gave out. Quiet when none. */
export function ComingFunctions({
  store,
  mine,
  items,
  units,
  onSaved,
}: {
  store: { id: string };
  /** The reader keeps this store: they give out and take back. */
  mine: boolean;
  items: Stocked[];
  units: Unit[];
  onSaved: (message: string) => Promise<void>;
}) {
  const coming = useQuery({
    queryKey: ['stores', store.id, 'functions'],
    queryFn: () =>
      apiJson<{ functions: Coming[]; capped: boolean }>(`/api/stores/functions?store=${store.id}`),
    retry: false,
  });
  const [open, setOpen] = useState<{ id: string; kind: 'issued' | 'returned' }>();
  if (!coming.data || coming.data.functions.length === 0) return null;
  const sheetFor = coming.data.functions.find((f) => f.id === open?.id);
  return (
    <details className="rounded-md border border-border bg-surface-raised p-4">
      <summary className="cursor-pointer font-semibold">
        {s.title} ({coming.data.functions.length})
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-sm text-text-muted">{s.lead}</p>
        {coming.data.capped ? <p className="text-sm text-text-muted">{s.capped}</p> : null}
        <ul className="flex flex-col divide-y divide-border">
          {coming.data.functions.map((f) => (
            <li key={f.id} className="flex flex-col gap-2 py-3">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {dateLabel(f.on)}
                {f.startTime ? ` · ${f.startTime}` : ''} · {f.nature}
                {f.held ? <Badge tone="neutral">{s.held}</Badge> : null}
                {f.open ? null : <Badge tone="warning">{s.off}</Badge>}
              </p>
              <p className="text-sm text-text-muted">
                {[f.place, s.guests(f.pax), f.menu.join(', ')].filter(Boolean).join(' · ')}
              </p>
              {f.lines.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-text-muted">
                        <th className="py-1 font-semibold">{s.ingredient}</th>
                        <th className="py-1 text-right font-semibold">{s.need}</th>
                        <th className="py-1 text-right font-semibold">{s.inStock}</th>
                        <th className="py-1 text-right font-semibold">{s.out}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {f.lines.map((l) => (
                        <tr key={l.ingredientId} className="border-b border-border last:border-b-0">
                          <td className="py-1">
                            {l.name} {l.short ? <Badge tone="warning">{s.short}</Badge> : null}
                          </td>
                          <td className="py-1 text-right tabular-nums">
                            {l.need === null ? '—' : showQuantity(milli(l.need), l.dimension)}
                          </td>
                          <td className="py-1 text-right tabular-nums">
                            {l.inStock === null ? '—' : showQuantity(milli(l.inStock), l.dimension)}
                          </td>
                          <td className="py-1 text-right tabular-nums">
                            {milli(l.out) === 0n ? '—' : showQuantity(milli(l.out), l.dimension)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {f.notEstimated.length > 0 ? (
                <p className="text-sm text-text-muted">
                  {s.notEstimated(f.notEstimated.join(', '))}
                </p>
              ) : null}
              {mine ? (
                <div className="flex flex-wrap gap-2">
                  {f.open ? (
                    <Button
                      variant="secondary"
                      aria-label={`${s.give}: ${f.nature}, ${dateLabel(f.on)}`}
                      onClick={() => setOpen({ id: f.id, kind: 'issued' })}
                    >
                      {s.give}
                    </Button>
                  ) : null}
                  {f.lines.some((l) => milli(l.out) > 0n) ? (
                    <Button
                      variant="ghost"
                      aria-label={`${s.takeBack}: ${f.nature}, ${dateLabel(f.on)}`}
                      onClick={() => setOpen({ id: f.id, kind: 'returned' })}
                    >
                      {s.takeBack}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      {open && sheetFor ? (
        <IssueSheet
          key={`${open.id}-${open.kind}`}
          storeId={store.id}
          kind={open.kind}
          fn={sheetFor}
          items={items}
          units={units}
          onClose={() => setOpen(undefined)}
          onSaved={async (n) => {
            setOpen(undefined);
            await onSaved(open.kind === 'issued' ? s.given(n) : s.taken(n));
          }}
        />
      ) : null}
    </details>
  );
}
