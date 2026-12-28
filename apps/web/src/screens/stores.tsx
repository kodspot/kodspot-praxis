// The Stores screen (Phase 21c; Kishan, 21 Dec 2026): one compact row per ingredient with what is
// in stock and its worth; a row opens its history in place, with wastage, a count and undo for
// those who keep the store. "Receive" records a delivery: one bill, many items, what was paid.
// Works on a phone and a laptop alike; nothing is a big card to swipe through.
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  PickerField,
  SelectField,
  Sheet,
  Switch,
  TextField,
} from '@praxis/ui';
import { formatRupees, milli, rupeesToPaise, showQuantity } from '@praxis/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { st } from '../messages-stores.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { ComingFunctions } from './function-stores.tsx';

const s = st.screen;

interface StoreSummary {
  id: string;
  name: string;
  isDefault: boolean;
  status: string;
  mine: boolean;
}
interface Item {
  ingredientId: string;
  name: string;
  category: string | null;
  dimension: string;
  archived: boolean;
  quantity: string;
  valuePaise: number;
  recorded: boolean;
  minQuantity: string | null;
  low: boolean;
}
interface Coming {
  practicals: {
    on: string;
    startTime: string;
    lab: string | null;
    batch: string;
    dishes: string[];
    notEstimated: string[];
  }[];
  notEstimated: string[];
  needs: { ingredientId: string; name: string; dimension: string; need: string; inStock: string }[];
}
interface Entry {
  id: string;
  kind: string;
  quantity: string;
  valuePaise: number;
  enteredQuantity: string | null;
  enteredUnit: string | null;
  pricePaise: number | null;
  bill: { receivedOn: string; supplier: string | null; billNo: string | null } | null;
  reason: string | null;
  by: string | null;
  practical: { on: string; dish: string; team: number } | null;
  function: { nature: string; on: string | null } | null;
  at: string;
  correctsId: string | null;
  corrected: boolean;
}
export interface Unit {
  id: string;
  code: string;
  name: string;
  dimension: string;
  toBaseFactor: number;
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
const amount = (quantity: string, dimension: string) => showQuantity(milli(quantity), dimension);
/** The college's day as YYYY-MM-DD, by this device: the server checks it against its own. */
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export default function StoresScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const allowed = can(me, 'stores.read');
  const stores = useQuery({
    queryKey: ['stores'],
    queryFn: () => apiJson<{ enabled: boolean; stores: StoreSummary[] }>('/api/stores'),
    enabled: allowed,
  });
  const [picked, setPicked] = useState<string>();
  let body;
  if (!allowed) body = <NoPermissionState title={s.noPermission} />;
  else if (stores.error)
    body = (
      <ErrorState
        title={navigator.onLine ? s.unreachable : s.offline}
        onRetry={() => void stores.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!stores.data) body = <LoadingList rows={6} label={s.loading} />;
  else if (!stores.data.enabled)
    body = (
      <EmptyState title={s.off}>
        <p className="text-sm text-text-muted">{s.offHint}</p>
      </EmptyState>
    );
  else {
    const active = stores.data.stores.filter((x) => x.status === 'active');
    // The person's own store first: a Stores Manager usually keeps one.
    const first = active.find((x) => x.mine && !can(me, 'settings.manage')) ?? active[0];
    const storeId = active.some((x) => x.id === picked) ? picked : first?.id;
    const store = active.find((x) => x.id === storeId);
    body = (
      <div className="flex flex-col gap-4">
        {active.length > 1 ? (
          <SelectField
            className="max-w-sm"
            label={s.store}
            value={storeId ?? ''}
            onChange={(e) => setPicked(e.target.value)}
            options={active.map((x) => ({ value: x.id, label: x.name }))}
          />
        ) : null}
        {store ? <Register key={store.id} store={store} /> : null}
      </div>
    );
  }
  return (
    <Shell data={data} me={me} active="stores">
      <PageHeader title={s.title}>{s.lead}</PageHeader>
      {body}
    </Shell>
  );
}

function Register({ store }: { store: StoreSummary }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [onlyRecorded, setOnlyRecorded] = useState(false);
  const [onlyLow, setOnlyLow] = useState(false);
  const [open, setOpen] = useState<Item>();
  const [receiving, setReceiving] = useState(false);
  const [notice, setNotice] = useState<string>();
  const stock = useQuery({
    queryKey: ['stores', store.id, 'stock'],
    queryFn: () => apiJson<{ mine: boolean; items: Item[] }>(`/api/stores/${store.id}/stock`),
  });
  const units = useQuery({
    queryKey: ['catalogue', 'units'],
    queryFn: () => apiJson<Unit[]>('/api/catalogue/units'),
    staleTime: 600_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['stores', store.id] });
  if (stock.error)
    return (
      <ErrorState
        title={navigator.onLine ? s.unreachable : s.offline}
        onRetry={() => void stock.refetch()}
        retryLabel={t.app.retry}
      />
    );
  if (!stock.data) return <LoadingList rows={6} label={s.loading} />;
  const mine = stock.data.mine;
  const needle = search.trim().toLowerCase();
  const shown = stock.data.items.filter(
    (i) =>
      (!onlyRecorded || i.recorded) &&
      (!onlyLow || i.low) &&
      (!needle ||
        i.name.toLowerCase().includes(needle) ||
        (i.category ?? '').toLowerCase().includes(needle)),
  );
  // Kept fresh in the sheet as entries are added.
  const current = open
    ? stock.data.items.find((i) => i.ingredientId === open.ingredientId)
    : undefined;
  return (
    <div className="flex flex-col gap-3">
      <Notice>{notice}</Notice>
      {mine ? (
        <div>
          <Button onClick={() => setReceiving(true)}>{s.receive}</Button>
        </div>
      ) : (
        <p className="text-sm text-text-muted">{s.readOnly}</p>
      )}
      <Waiting store={store} mine={mine} onCounted={refresh} />
      <ComingPractical store={store} />
      <ComingFunctions
        store={store}
        mine={mine}
        items={stock.data.items}
        units={units.data ?? []}
        onSaved={async (message) => {
          setNotice(message);
          await refresh();
        }}
      />
      {stock.data.items.length === 0 ? (
        <EmptyState title={s.emptyCatalogue} />
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-4">
            <TextField
              className="min-w-56 flex-1"
              label={s.search}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Switch
              label={s.onlyRecorded}
              checked={onlyRecorded}
              onCheckedChange={setOnlyRecorded}
            />
            {stock.data.items.some((i) => i.low) ? (
              <Switch label={s.onlyLow} checked={onlyLow} onCheckedChange={setOnlyLow} />
            ) : null}
          </div>
          {shown.length === 0 ? (
            <EmptyState title={s.empty} />
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border bg-surface-raised">
              {shown.map((item) => {
                const below = milli(item.quantity) < 0n;
                return (
                  <li key={item.ingredientId}>
                    <button
                      type="button"
                      className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/25"
                      onClick={() => setOpen(item)}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-semibold">{item.name}</span>
                          {item.low ? <Badge tone="warning">{s.low}</Badge> : null}
                        </span>
                        {item.category ? (
                          <span className="block truncate text-xs text-text-muted">
                            {item.category}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 flex-col items-end">
                        <span
                          className={`tabular font-semibold ${below ? 'text-danger' : ''}`}
                          title={below ? s.below : undefined}
                        >
                          {item.recorded ? amount(item.quantity, item.dimension) : '—'}
                        </span>
                        <span className="tabular text-xs text-text-muted">
                          {item.recorded ? s.worth(formatRupees(item.valuePaise)) : s.nothing}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {open && current ? (
        <ItemSheet
          store={store}
          item={current}
          mine={mine}
          units={units.data ?? []}
          onClose={() => setOpen(undefined)}
          onChanged={refresh}
        />
      ) : null}
      {receiving ? (
        <ReceiveSheet
          store={store}
          items={stock.data.items.filter((i) => !i.archived)}
          units={units.data ?? []}
          onClose={() => setReceiving(false)}
          onSaved={async (lines) => {
            setReceiving(false);
            setNotice(s.received(lines));
            await refresh();
          }}
        />
      ) : null}
    </div>
  );
}

/** One ingredient in one store: its stock, its history, and the changes a keeper may make. */
function ItemSheet({
  store,
  item,
  mine,
  units,
  onClose,
  onChanged,
}: {
  store: StoreSummary;
  item: Item;
  mine: boolean;
  units: Unit[];
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const action = useAction();
  const [form, setForm] = useState<'wastage' | 'count' | Entry>();
  // A page at a time, newest first; older entries on request, so none is out of reach (audit A72).
  const pages = useInfiniteQuery({
    queryKey: ['stores', store.id, 'history', item.ingredientId],
    queryFn: ({ pageParam }) =>
      apiJson<{ items: Entry[]; more: boolean }>(
        `/api/stores/${store.id}/stock/${item.ingredientId}${pageParam ? `?before=${pageParam}` : ''}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.more ? last.items.at(-1)?.id : undefined),
  });
  const history = pages.data?.pages.flatMap((p) => p.items);
  const done = async () => {
    setForm(undefined);
    await onChanged();
  };
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={item.name}
      description={store.name}
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between gap-3 rounded-md bg-surface-sunken p-4">
          <span className="text-sm text-text-muted">{s.inStock}</span>
          <span className="flex flex-col items-end">
            <span className="tabular text-2xl font-semibold">
              {amount(item.quantity, item.dimension)}
            </span>
            <span className="tabular text-sm text-text-muted">
              {s.worth(formatRupees(item.valuePaise))}
            </span>
          </span>
        </div>
        <Problem>{action.error}</Problem>
        <Minimum store={store} item={item} mine={mine} units={units} onSaved={onChanged} />
        {mine && !form ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setForm('wastage')}>
              {s.wastage}
            </Button>
            <Button variant="secondary" onClick={() => setForm('count')}>
              {s.count}
            </Button>
          </div>
        ) : null}
        {form === 'wastage' || form === 'count' ? (
          <Adjust
            kind={form}
            store={store}
            item={item}
            units={units.filter((u) => u.dimension === item.dimension)}
            onCancel={() => setForm(undefined)}
            onSaved={done}
          />
        ) : form ? (
          <div className="flex flex-col gap-3 rounded-md border border-border p-4">
            <h3 className="font-semibold">{s.undoTitle}</h3>
            <p className="text-sm text-text-muted">{s.undoLead}</p>
            <Undo store={store} entry={form} onCancel={() => setForm(undefined)} onSaved={done} />
          </div>
        ) : null}
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">{s.history}</h3>
          {pages.error ? (
            <ErrorState
              title={s.unreachable}
              onRetry={() => void pages.refetch()}
              retryLabel={t.app.retry}
            />
          ) : !history ? (
            <LoadingList rows={3} label={s.loading} />
          ) : history.length === 0 ? (
            <p className="text-sm text-text-muted">{s.noHistory}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {history.map((e) => (
                <li key={e.id} className="flex flex-col gap-1 py-2">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-semibold">
                      {s.kinds[e.kind] ?? e.kind}
                      {e.corrected ? <Badge tone="neutral">{s.undone}</Badge> : null}
                    </span>
                    <span
                      className={`tabular font-semibold ${milli(e.quantity) < 0n ? 'text-text-muted' : ''}`}
                    >
                      {milli(e.quantity) > 0n ? '+' : ''}
                      {amount(e.quantity, item.dimension)}
                    </span>
                  </span>
                  <span className="text-xs text-text-muted">
                    {[
                      e.bill ? s.bill(e.bill.supplier, e.bill.billNo) : null,
                      e.pricePaise === null ? null : s.paid(formatRupees(e.pricePaise)),
                      e.reason,
                      e.practical
                        ? s.practical(e.practical.on, e.practical.dish, e.practical.team)
                        : null,
                      e.function ? s.function(e.function.nature, e.function.on) : null,
                      e.by ? s.by(e.by, when(e.at)) : when(e.at),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {/* What a practical used, and a count's share of it, follow its sheets. */}
                  {mine && e.kind !== 'correction' && !e.practical && !e.corrected && !form ? (
                    <span>
                      <Button
                        variant="ghost"
                        className="-ml-3 text-sm"
                        aria-label={s.undoOf(`${s.kinds[e.kind] ?? e.kind}, ${when(e.at)}`)}
                        onClick={() => setForm(e)}
                      >
                        {s.undo}
                      </Button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {pages.hasNextPage ? (
            <span>
              <Button
                variant="secondary"
                loading={pages.isFetchingNextPage}
                onClick={() => void pages.fetchNextPage()}
              >
                {s.olderHistory}
              </Button>
            </span>
          ) : null}
        </section>
      </div>
    </Sheet>
  );
}

function Adjust({
  kind,
  store,
  item,
  units,
  onCancel,
  onSaved,
}: {
  kind: 'wastage' | 'count';
  store: StoreSummary;
  item: Item;
  units: Unit[];
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const action = useAction();
  const [quantity, setQuantity] = useState('');
  const [unitId, setUnitId] = useState(units[0]?.id ?? '');
  const [reason, setReason] = useState('');
  // What the counted stock is worth: optional, asked by the server when it cannot tell (audit A5).
  const [worth, setWorth] = useState('');
  // Made when the form opens: Save pressed again after a lost answer records nothing more (A6).
  const [clientId] = useState(() => crypto.randomUUID());
  return (
    <form
      className="flex flex-col gap-3 rounded-md border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          await apiJson(`/api/stores/${store.id}/adjustments`, 'POST', {
            kind,
            ingredientId: item.ingredientId,
            quantity: Number(quantity),
            unitId,
            ...(reason.trim() ? { reason: reason.trim() } : {}),
            clientId,
            ...(kind === 'count' && rupeesToPaise(worth) !== null
              ? { worthPaise: rupeesToPaise(worth) }
              : {}),
          });
          await onSaved();
        });
      }}
    >
      <h3 className="font-semibold">
        {kind === 'wastage' ? s.wastageTitle(item.name) : s.countTitle(item.name)}
      </h3>
      <p className="text-sm text-text-muted">{kind === 'wastage' ? s.wastageLead : s.countLead}</p>
      <Problem>{action.error}</Problem>
      <div className="flex flex-wrap items-end gap-2">
        <TextField
          className="w-36"
          label={kind === 'count' ? s.counted : s.quantity}
          inputMode="decimal"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          error={action.issues.quantity}
        />
        <SelectField
          className="w-28"
          label={s.unit}
          value={unitId}
          onChange={(e) => setUnitId(e.target.value)}
          options={units.map((u) => ({ value: u.id, label: u.code }))}
          error={action.issues.unitId}
        />
      </div>
      {kind === 'count' ? (
        <TextField
          className="w-48"
          label={s.worthLabel}
          description={s.worthHint}
          inputMode="decimal"
          value={worth}
          onChange={(e) => setWorth(e.target.value)}
          error={
            worth.trim() !== '' && rupeesToPaise(worth) === null
              ? s.worthInvalid
              : action.issues.worthPaise
          }
        />
      ) : null}
      <TextField
        label={kind === 'count' ? `${s.reason} (optional)` : s.reason}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        error={action.issues.reason}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          loading={action.busy}
          disabled={
            quantity.trim() === '' ||
            Number.isNaN(Number(quantity)) ||
            (worth.trim() !== '' && rupeesToPaise(worth) === null)
          }
        >
          {s.save}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {s.cancel}
        </Button>
      </div>
    </form>
  );
}

function Undo({
  store,
  entry,
  onCancel,
  onSaved,
}: {
  store: StoreSummary;
  entry: Entry;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const action = useAction();
  const [reason, setReason] = useState('');
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          await apiJson(`/api/stores/${store.id}/entries/${entry.id}/correct`, 'POST', {
            reason: reason.trim(),
          });
          await onSaved();
        });
      }}
    >
      <Problem>{action.error}</Problem>
      <TextField
        label={s.reason}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        error={action.issues.reason}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" loading={action.busy} disabled={!reason.trim()}>
          {s.undo}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {s.cancel}
        </Button>
      </div>
    </form>
  );
}

interface Line {
  key: number;
  ingredientId: string;
  quantity: string;
  unitId: string;
  price: string;
}

/** A delivery: the bill's details once, then one compact row per item. */
function ReceiveSheet({
  store,
  items,
  units,
  onClose,
  onSaved,
}: {
  store: StoreSummary;
  items: Item[];
  units: Unit[];
  onClose: () => void;
  onSaved: (lines: number) => Promise<void>;
}) {
  const action = useAction();
  const [receivedOn, setReceivedOn] = useState(today);
  // Made when the sheet opens: Save pressed again after a lost answer records nothing more (A6).
  const [clientId] = useState(() => crypto.randomUUID());
  const [supplier, setSupplier] = useState('');
  const [billNo, setBillNo] = useState('');
  const [next, setNext] = useState(2);
  const [lines, setLines] = useState<Line[]>([
    { key: 1, ingredientId: '', quantity: '', unitId: '', price: '' },
  ]);
  const dimensionOf = (ingredientId: string) =>
    items.find((i) => i.ingredientId === ingredientId)?.dimension;
  const change = (key: number, patch: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const total = lines.reduce((sum, l) => sum + (rupeesToPaise(l.price) ?? 0), 0);
  const ready = lines.every(
    (l) => l.ingredientId && l.unitId && Number(l.quantity) > 0 && rupeesToPaise(l.price) !== null,
  );
  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={s.receiveTitle}
      description={`${store.name}. ${s.receiveLead}`}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await apiJson(`/api/stores/${store.id}/receipts`, 'POST', {
              clientId,
              receivedOn,
              ...(supplier.trim() ? { supplier: supplier.trim() } : {}),
              ...(billNo.trim() ? { billNo: billNo.trim() } : {}),
              lines: lines.map((l) => ({
                ingredientId: l.ingredientId,
                quantity: Number(l.quantity),
                unitId: l.unitId,
                pricePaise: rupeesToPaise(l.price) ?? 0,
              })),
            });
            await onSaved(lines.length);
          });
        }}
      >
        <Problem>{action.error}</Problem>
        <div className="flex flex-wrap gap-2">
          <PickerField
            className="w-44"
            label={s.receivedOn}
            type="date"
            value={receivedOn}
            onChange={(e) => setReceivedOn(e.target.value)}
            error={action.issues.receivedOn}
          />
          <TextField
            className="min-w-40 flex-1"
            label={s.supplier}
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
          />
          <TextField
            className="w-40"
            label={s.billNo}
            value={billNo}
            onChange={(e) => setBillNo(e.target.value)}
          />
        </div>
        <ol className="flex flex-col divide-y divide-border">
          {lines.map((l, i) => {
            const dimension = dimensionOf(l.ingredientId);
            const fitting = units.filter((u) => u.dimension === dimension);
            return (
              <li key={l.key} className="flex flex-col gap-2 py-3" aria-label={s.item(i + 1)}>
                <SelectField
                  label={`${s.item(i + 1)}: ${s.ingredient}`}
                  value={l.ingredientId}
                  onChange={(e) => {
                    const d = dimensionOf(e.target.value);
                    const unit = units.find((u) => u.dimension === d);
                    change(l.key, { ingredientId: e.target.value, unitId: unit?.id ?? '' });
                  }}
                  options={[
                    { value: '', label: s.choose },
                    ...items.map((x) => ({ value: x.ingredientId, label: x.name })),
                  ]}
                  error={action.issues[`lines.${i}.ingredientId`]}
                />
                <div className="flex flex-wrap items-end gap-2">
                  <TextField
                    className="w-28"
                    label={s.quantity}
                    inputMode="decimal"
                    value={l.quantity}
                    onChange={(e) => change(l.key, { quantity: e.target.value })}
                    error={action.issues[`lines.${i}.quantity`]}
                  />
                  <SelectField
                    className="w-32"
                    label={s.unit}
                    value={l.unitId}
                    onChange={(e) => change(l.key, { unitId: e.target.value })}
                    options={fitting.map((u) => ({ value: u.id, label: u.code }))}
                    // Units follow the item's kind (weight, volume, pieces): none before one is chosen
                    // (Kishan, 22 Dec 2026: it looked as if it would not open).
                    placeholder={l.ingredientId ? s.choose : s.ingredientFirst}
                    error={action.issues[`lines.${i}.unitId`]}
                  />
                  <TextField
                    className="w-32"
                    label={s.price}
                    inputMode="decimal"
                    value={l.price}
                    onChange={(e) => change(l.key, { price: e.target.value })}
                    error={action.issues[`lines.${i}.pricePaise`]}
                  />
                  {lines.length > 1 ? (
                    <Button
                      variant="ghost"
                      aria-label={s.removeLine(i + 1)}
                      onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
                    >
                      ×
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="secondary"
            disabled={lines.length >= 100}
            onClick={() => {
              setLines((all) => [
                ...all,
                { key: next, ingredientId: '', quantity: '', unitId: '', price: '' },
              ]);
              setNext((n) => n + 1);
            }}
          >
            {s.addLine}
          </Button>
          <span className="tabular font-semibold">{s.total(formatRupees(total))}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={action.busy} disabled={!ready}>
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

interface WaitingLine {
  ingredientId: string | null;
  name: string;
  fromDimension: string | null;
  ownDimension: string | null;
  sheets: number;
  suggestion: number | null;
  /** More than a sheet could have used: not taken; the keeper counts the shelf. */
  tooMuch: boolean;
  /** Its weight is set and its sheets are still being counted, a round at a time: `suggestion` is
   * the weight set, and saving it again goes on. */
  counting: boolean;
}

/**
 * What submitted sheets used in a way the store cannot count by itself (Phase 21d): free text,
 * or pieces and spoons of something kept by weight. Whoever keeps the store sets the weight once;
 * the waiting lines are counted at once. Shown only when there is something to show.
 */
function Waiting({
  store,
  mine,
  onCounted,
}: {
  store: StoreSummary;
  mine: boolean;
  onCounted: () => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [factor, setFactor] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string>();
  const waiting = useQuery({
    queryKey: ['stores', store.id, 'uncounted'],
    queryFn: () =>
      apiJson<{ items: WaitingLine[]; capped: boolean }>(`/api/stores/${store.id}/uncounted`),
  });
  // Quiet when it cannot load: the stock below still shows; the list returns with a refresh.
  if (!waiting.data || waiting.data.items.length === 0)
    return notice ? <Notice>{notice}</Notice> : null;
  return (
    <section
      aria-label={s.waitingTitle}
      className="flex flex-col gap-3 rounded-md border border-warning/40 bg-surface-raised p-4"
    >
      <h2 className="font-semibold">{s.waitingTitle}</h2>
      <p className="text-sm text-text-muted">{s.waitingLead}</p>
      {waiting.data.capped ? <p className="text-sm text-text-muted">{s.waitingCapped}</p> : null}
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      <ul className="flex flex-col divide-y divide-border">
        {waiting.data.items.map((w) => {
          const key = `${w.ingredientId ?? w.name}|${w.fromDimension ?? ''}|${w.tooMuch ? 'much' : ''}`;
          const value = factor[key] ?? (w.suggestion === null ? '' : String(w.suggestion));
          return (
            <li key={key} className="flex flex-col gap-2 py-2">
              <span>
                <span className="font-semibold">{w.name}</span>
                <span className="block text-sm text-text-muted">
                  {w.tooMuch
                    ? s.waitingTooMuch(w.sheets)
                    : w.counting
                      ? s.waitingCounting(w.sheets)
                      : w.ingredientId && w.fromDimension && w.ownDimension
                        ? s.waitingUsed(
                            s.kindWord[w.fromDimension] ?? w.fromDimension,
                            s.kindWord[w.ownDimension] ?? w.ownDimension,
                            w.sheets,
                          )
                        : s.waitingFree(w.sheets)}
                </span>
              </span>
              {mine && w.ingredientId && w.fromDimension && w.ownDimension ? (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const from = w.fromDimension ?? '';
                    void action.run(async () => {
                      const done = await apiJson<{ counted: number; left: number }>(
                        `/api/ingredients/${w.ingredientId}/conversions`,
                        'PUT',
                        { fromDimension: from, factor: Number(value) },
                      );
                      setNotice(s.countedFor(done.counted, done.left));
                      await queryClient.invalidateQueries({
                        queryKey: ['stores', store.id, 'uncounted'],
                      });
                      await onCounted();
                    });
                  }}
                >
                  <TextField
                    className="w-40"
                    label={s.conversionLabel(
                      s.oneOf[w.fromDimension] ?? w.fromDimension,
                      s.baseOf[w.ownDimension] ?? w.ownDimension,
                    )}
                    inputMode="decimal"
                    value={value}
                    onChange={(e) => setFactor((all) => ({ ...all, [key]: e.target.value }))}
                  />
                  {w.suggestion === null ? null : (
                    <span className="pb-3 text-sm text-text-muted">
                      {w.counting ? s.setAt(w.suggestion) : s.suggested(w.suggestion)}
                    </span>
                  )}
                  <Button
                    type="submit"
                    variant="secondary"
                    aria-label={s.setConversionOf(w.name)}
                    loading={action.busy}
                    disabled={!(Number(value) > 0)}
                  >
                    {s.setConversion}
                  </Button>
                </form>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The least to keep of an ingredient in a store (Phase 21e): below it, the row is marked low. */
function Minimum({
  store,
  item,
  mine,
  units,
  onSaved,
}: {
  store: StoreSummary;
  item: Item;
  mine: boolean;
  units: Unit[];
  onSaved: () => Promise<unknown>;
}) {
  const action = useAction();
  const fitting = units.filter((u) => u.dimension === item.dimension);
  const [editing, setEditing] = useState(false);
  const [quantity, setQuantity] = useState('');
  const [unitId, setUnitId] = useState(fitting[0]?.id ?? '');
  const save = (value: number | null) =>
    void action.run(async () => {
      await apiJson(`/api/stores/${store.id}/stock/${item.ingredientId}/minimum`, 'PUT', {
        quantity: value,
        unitId: value === null ? null : unitId,
      });
      setEditing(false);
      await onSaved();
    });
  return (
    <section className="flex flex-col gap-2">
      <span className="text-sm">
        {item.minQuantity === null
          ? s.minimumNone
          : s.minimumIs(amount(item.minQuantity, item.dimension))}
      </span>
      <Problem>{action.error}</Problem>
      {mine && editing ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save(Number(quantity));
          }}
        >
          <TextField
            className="w-32"
            label={s.minimum}
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            error={action.issues.quantity}
          />
          <SelectField
            className="w-24"
            label={s.unit}
            value={unitId}
            onChange={(e) => setUnitId(e.target.value)}
            options={fitting.map((u) => ({ value: u.id, label: u.code }))}
          />
          <Button type="submit" loading={action.busy} disabled={!(Number(quantity) > 0)}>
            {s.save}
          </Button>
          <Button variant="ghost" onClick={() => setEditing(false)}>
            {s.cancel}
          </Button>
        </form>
      ) : mine ? (
        <span className="flex flex-wrap gap-2">
          <Button variant="ghost" className="-ml-3 text-sm" onClick={() => setEditing(true)}>
            {s.setMinimum}
          </Button>
          {item.minQuantity === null ? null : (
            <Button
              variant="ghost"
              className="text-sm"
              disabled={action.busy}
              onClick={() => save(null)}
            >
              {s.clearMinimum}
            </Button>
          )}
        </span>
      ) : null}
    </section>
  );
}

/**
 * The practicals of the next days that draw from this store, and what may run short (Phase 21e).
 * An estimate, said as one. Quiet when it cannot load: the stock below still shows.
 */
function ComingPractical({ store }: { store: StoreSummary }) {
  const coming = useQuery({
    queryKey: ['stores', store.id, 'upcoming'],
    queryFn: () => apiJson<Coming>(`/api/stores/${store.id}/upcoming`),
  });
  if (!coming.data) return null;
  const short = coming.data.needs.filter((n) => milli(n.need) > milli(n.inStock));
  return (
    <details
      className="rounded-md border border-border bg-surface-raised p-4"
      open={short.length > 0}
    >
      <summary className="cursor-pointer font-semibold">
        {s.comingTitle}
        {short.length > 0 ? (
          <span className="ml-2">
            <Badge tone="warning">{`${s.shortTitle}: ${short.length}`}</Badge>
          </span>
        ) : null}
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        {coming.data.practicals.length === 0 ? (
          <p className="text-sm text-text-muted">{s.comingNone}</p>
        ) : (
          <>
            <p className="text-sm text-text-muted">{s.comingLead}</p>
            <ul className="flex flex-col gap-2">
              {coming.data.practicals.map((p) => (
                <li key={`${p.on}${p.startTime}${p.batch}`} className="flex flex-col">
                  <span className="text-sm font-semibold">
                    {s.practicalLine(p.on, p.startTime, p.lab, p.batch)}
                  </span>
                  <span className="text-sm text-text-muted">{p.dishes.join(', ')}</span>
                  {p.notEstimated.length > 0 ? (
                    <span className="text-xs text-text-muted">{s.noRecipe(p.notEstimated)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
            {coming.data.notEstimated.length > 0 ? (
              <p className="text-sm text-text-muted">{s.noConversion(coming.data.notEstimated)}</p>
            ) : null}
            {short.length === 0 ? (
              <p className="text-sm">
                {coming.data.notEstimated.length > 0 ? s.enoughOfRest : s.enough}
              </p>
            ) : (
              <section className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold">{s.shortTitle}</h3>
                <ul className="flex flex-col divide-y divide-border">
                  {short.map((n) => (
                    <li key={n.ingredientId} className="flex flex-wrap justify-between gap-2 py-1">
                      <span className="font-semibold">{n.name}</span>
                      <span className="tabular text-sm">
                        {s.short(amount(n.need, n.dimension), amount(n.inStock, n.dimension))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </details>
  );
}
