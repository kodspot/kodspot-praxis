// The catalogue (J2): ingredients with their other names, and dishes with their default lines.
// Everyone reads it; the principal, or a professor with the grant, edits it. Loaded when opened.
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
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useDeferredValue, useState, type FormEvent, type ReactNode } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, can, field, type Bootstrap, type Me } from '../api.ts';
import { c } from '../messages-catalogue.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';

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
  category: string | null;
  status: string;
  usedBy: number;
}
interface DishSummary {
  id: string;
  code: string;
  name: string;
  basePax: number;
  status: string;
  lines: number;
}
interface DishLine {
  ingredientId: string;
  ingredientName?: string;
  quantity: number | '';
  unitId: string;
  miseEnPlace: string | null;
}
interface Dish {
  id: string;
  code: string;
  name: string;
  basePax: number;
  cookingTimeMin: number | null;
  temperatureC: number | null;
  portionSize: number | null;
  portionUnitId: string | null;
  status: string;
  lines: DishLine[];
}

const unitsQuery = {
  queryKey: ['catalogue', 'units'],
  queryFn: () => apiJson<Unit[]>('/api/catalogue/units'),
  staleTime: 600_000,
};
const listUrl = (kind: string, q: string, archived: boolean) => {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (archived) params.set('archived', 'include');
  const query = params.toString();
  return `/api/catalogue/${kind}${query ? `?${query}` : ''}`;
};

/** A list with its five states: no permission, loading, error or offline, empty, no match. */
function ListStates<T>({
  query,
  searching,
  empty,
  children,
}: {
  query: { isPending: boolean; error: unknown; data: T[] | undefined; refetch: () => unknown };
  searching: boolean;
  empty: ReactNode;
  children: (rows: T[]) => ReactNode;
}) {
  if (query.error instanceof ApiError && query.error.status === 403)
    return <NoPermissionState title={c.noPermission} />;
  if (query.isPending) return <LoadingList rows={4} label={c.loading} />;
  if (query.error || !query.data)
    return (
      <ErrorState
        title={navigator.onLine ? c.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  if (query.data.length === 0) return searching ? <EmptyState title={c.noMatch} /> : empty;
  return children(query.data);
}

export default function CatalogueScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const [tab, setTab] = useState('dishes');
  const edit = can(me, 'catalogue.edit');
  if (!can(me, 'catalogue.read')) {
    return (
      <Shell data={data} me={me} active="catalogue">
        <NoPermissionState title={c.noPermission} />
      </Shell>
    );
  }
  return (
    <Shell data={data} me={me} active="catalogue">
      <PageHeader title={c.title}>{edit ? c.lead : `${c.lead} ${c.readOnly}`}</PageHeader>
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'dishes', label: c.dishes, content: <Dishes edit={edit} /> },
          { value: 'ingredients', label: c.ingredients, content: <Ingredients edit={edit} /> },
        ]}
      />
    </Shell>
  );
}

function Toolbar({
  label,
  search,
  onSearch,
  archived,
  onArchived,
  action,
}: {
  label: string;
  search: string;
  onSearch: (value: string) => void;
  archived: boolean;
  onArchived: (value: boolean) => void;
  action: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-col gap-3">
      <TextField
        label={label}
        type="search"
        value={search}
        onChange={(e) => onSearch(e.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Switch label={c.showArchived} checked={archived} onCheckedChange={onArchived} />
        {action}
      </div>
    </div>
  );
}

function Ingredients({ edit }: { edit: boolean }) {
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState<Ingredient | 'new'>();
  const q = useDeferredValue(search);
  const units = useQuery(unitsQuery);
  const list = useQuery({
    queryKey: ['catalogue', 'ingredients', q, archived],
    queryFn: () => apiJson<Ingredient[]>(listUrl('ingredients', q, archived)),
  });
  const unitCode = (id: string) => units.data?.find((u) => u.id === id)?.code ?? '';
  const add = edit ? (
    <Button onClick={() => setOpen('new')}>
      <Plus aria-hidden className="size-4" />
      {c.ingredient.add}
    </Button>
  ) : null;
  return (
    <>
      <Toolbar
        label={c.searchIngredients}
        search={search}
        onSearch={setSearch}
        archived={archived}
        onArchived={setArchived}
        action={add}
      />
      <ListStates
        query={list}
        searching={q.trim() !== ''}
        empty={
          <EmptyState title={c.ingredient.emptyTitle} action={add}>
            {c.ingredient.empty}
          </EmptyState>
        }
      >
        {(rows) => (
          <Card className="px-4">
            <ul>
              {rows.map((x) => (
                <li key={x.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    disabled={!edit}
                    onClick={() => setOpen(x)}
                    className="flex min-h-14 w-full items-center gap-3 py-2.5 text-left disabled:cursor-default"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{x.name}</span>
                      <span className="block truncate text-sm text-text-muted">
                        {[x.aliases.join(', '), unitCode(x.defaultUnitId), x.category]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {x.status === 'archived' ? <Badge tone="neutral">{c.archived}</Badge> : null}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </ListStates>
      {open ? (
        <IngredientSheet
          ingredient={open === 'new' ? undefined : open}
          units={units}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
    </>
  );
}

function IngredientSheet({
  ingredient,
  units,
  onClose,
}: {
  ingredient: Ingredient | undefined;
  units: { data: Unit[] | undefined; error: unknown; refetch: () => unknown };
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const action = useAction();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['catalogue'] });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      name: field(form, 'name'),
      aliases: field(form, 'aliases')
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
      defaultUnitId: field(form, 'unit'),
      category: field(form, 'category').trim() || null,
    };
    void action.run(async () => {
      await (ingredient
        ? apiJson(`/api/catalogue/ingredients/${ingredient.id}`, 'PATCH', body)
        : apiJson('/api/catalogue/ingredients', 'POST', body));
      await refresh();
      onClose();
    });
  }
  const setStatus = (status: 'active' | 'archived') =>
    void action.run(async () => {
      await apiJson(`/api/catalogue/ingredients/${ingredient?.id}/status`, 'POST', { status });
      await refresh();
      onClose();
    });

  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={ingredient ? ingredient.name : c.ingredient.add}
    >
      {/* The form waits for the units, so its unit choice is never empty. */}
      {units.data ? (
        <IngredientForm
          ingredient={ingredient}
          units={units.data}
          action={action}
          onSubmit={submit}
          onStatus={setStatus}
        />
      ) : units.error ? (
        <ErrorState
          title={navigator.onLine ? c.unreachable : t.app.offlineAction}
          onRetry={() => void units.refetch()}
          retryLabel={t.app.retry}
        />
      ) : (
        <LoadingList rows={3} label={c.loading} />
      )}
    </Sheet>
  );
}

function IngredientForm({
  ingredient,
  units,
  action,
  onSubmit: submit,
  onStatus: setStatus,
}: {
  ingredient: Ingredient | undefined;
  units: Unit[];
  action: ReturnType<typeof useAction>;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onStatus: (status: 'active' | 'archived') => void;
}) {
  return (
    <>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField
          label={c.ingredient.name}
          name="name"
          defaultValue={ingredient?.name}
          required
          error={action.issues.name}
        />
        <TextField
          label={c.ingredient.aliases}
          name="aliases"
          defaultValue={ingredient?.aliases.join(', ')}
          description={c.ingredient.aliasesHint}
        />
        <SelectField
          label={c.ingredient.unit}
          name="unit"
          defaultValue={ingredient?.defaultUnitId ?? units[0]?.id}
          options={units.map((u) => ({ value: u.id, label: `${u.name} (${u.code})` }))}
          error={action.issues.defaultUnitId}
        />
        <TextField
          label={c.ingredient.category}
          name="category"
          defaultValue={ingredient?.category ?? ''}
          description={c.ingredient.categoryHint}
        />
        <Problem>{action.error}</Problem>
        <Button type="submit" size="lg" wide loading={action.busy}>
          {c.save}
        </Button>
        {ingredient ? (
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            {ingredient.status === 'active' ? (
              <>
                <p className="text-sm text-text-muted">
                  {c.ingredient.archiveNote(ingredient.usedBy)}
                </p>
                <Button
                  variant="ghost"
                  disabled={action.busy}
                  onClick={() => setStatus('archived')}
                >
                  {c.archive}
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                disabled={action.busy}
                onClick={() => setStatus('active')}
              >
                {c.restore}
              </Button>
            )}
          </div>
        ) : null}
      </form>
    </>
  );
}

function Dishes({ edit }: { edit: boolean }) {
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState<string>();
  const q = useDeferredValue(search);
  const list = useQuery({
    queryKey: ['catalogue', 'dishes', q, archived],
    queryFn: () => apiJson<DishSummary[]>(listUrl('dishes', q, archived)),
  });
  const add = edit ? (
    <Button onClick={() => setOpen('new')}>
      <Plus aria-hidden className="size-4" />
      {c.dish.add}
    </Button>
  ) : null;
  return (
    <>
      <Toolbar
        label={c.search}
        search={search}
        onSearch={setSearch}
        archived={archived}
        onArchived={setArchived}
        action={add}
      />
      <ListStates
        query={list}
        searching={q.trim() !== ''}
        empty={
          <EmptyState title={c.dish.emptyTitle} action={add}>
            {c.dish.empty}
          </EmptyState>
        }
      >
        {(rows) => (
          <Card className="px-4">
            <ul>
              {rows.map((x) => (
                <li key={x.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setOpen(x.id)}
                    className="flex min-h-14 w-full items-center gap-3 py-2.5 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{x.name}</span>
                      <span className="block truncate text-sm text-text-muted">
                        {x.code} · {c.dish.summary(x.basePax, x.lines)}
                      </span>
                    </span>
                    {x.status === 'archived' ? <Badge tone="neutral">{c.archived}</Badge> : null}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </ListStates>
      {open ? (
        <DishSheet
          id={open === 'new' ? undefined : open}
          edit={edit}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
    </>
  );
}

function DishSheet({
  id,
  edit,
  onClose,
}: {
  id: string | undefined;
  edit: boolean;
  onClose: () => void;
}) {
  const dish = useQuery({
    queryKey: ['catalogue', 'dish', id],
    queryFn: () => apiJson<Dish>(`/api/catalogue/dishes/${id}`),
    enabled: !!id,
  });
  const units = useQuery(unitsQuery);
  const ingredients = useQuery({
    queryKey: ['catalogue', 'ingredients', '', false],
    queryFn: () => apiJson<Ingredient[]>(listUrl('ingredients', '', false)),
  });
  const ready = (!id || dish.data) && units.data && ingredients.data;
  const failed = dish.error ?? units.error ?? ingredients.error;
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={id ? (dish.data?.name ?? c.dishes) : c.dish.add}
      description={edit ? undefined : c.readOnly}
    >
      {ready ? (
        <DishForm
          dish={dish.data}
          units={units.data}
          ingredients={ingredients.data}
          edit={edit}
          onClose={onClose}
        />
      ) : failed ? (
        <ErrorState
          title={navigator.onLine ? c.unreachable : t.app.offlineAction}
          onRetry={() => void Promise.all([dish.refetch(), units.refetch(), ingredients.refetch()])}
          retryLabel={t.app.retry}
        />
      ) : (
        <LoadingList rows={4} label={c.loading} />
      )}
    </Sheet>
  );
}

const numberOrNull = (text: string) => (text.trim() === '' ? null : Number(text));

function DishForm({
  dish,
  units,
  ingredients,
  edit,
  onClose,
}: {
  dish: Dish | undefined;
  units: Unit[];
  ingredients: Ingredient[];
  edit: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [notice, setNotice] = useState<string>();
  const [lines, setLines] = useState<(DishLine & { key: number })[]>(() =>
    (dish?.lines ?? []).map((line, key) => ({ ...line, key })),
  );
  const [nextKey, setNextKey] = useState(lines.length);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['catalogue'] });
  const unitOptions = units.map((u) => ({ value: u.id, label: u.code }));
  // An archived ingredient the dish already uses stays choosable for its own line.
  const optionsFor = (line: DishLine) => [
    ...(ingredients.some((i) => i.id === line.ingredientId) || !line.ingredientName
      ? []
      : [
          {
            value: line.ingredientId,
            label: `${line.ingredientName} (${c.archived.toLowerCase()})`,
          },
        ]),
    ...ingredients.map((i) => ({ value: i.id, label: i.name })),
  ];
  const change = (key: number, patch: Partial<DishLine>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () => {
    const first = ingredients[0];
    if (!first) return;
    setLines((all) => [
      ...all,
      {
        key: nextKey,
        ingredientId: first.id,
        quantity: '',
        unitId: first.defaultUnitId,
        miseEnPlace: null,
      },
    ]);
    setNextKey((k) => k + 1);
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      code: field(form, 'code'),
      name: field(form, 'name'),
      basePax: Number(field(form, 'basePax')),
      cookingTimeMin: numberOrNull(field(form, 'time')),
      temperatureC: numberOrNull(field(form, 'temperature')),
      portionSize: numberOrNull(field(form, 'portion')),
      portionUnitId: field(form, 'portionUnit') || null,
      lines: lines.map((l) => ({
        ingredientId: l.ingredientId,
        quantity: Number(l.quantity),
        unitId: l.unitId,
        miseEnPlace: l.miseEnPlace?.trim() ? l.miseEnPlace.trim() : null,
      })),
    };
    void action.run(async () => {
      await (dish
        ? apiJson(`/api/catalogue/dishes/${dish.id}`, 'PATCH', body)
        : apiJson('/api/catalogue/dishes', 'POST', body));
      await refresh();
      if (dish) setNotice(c.saved);
      else onClose();
    });
  }
  const setStatus = (status: 'active' | 'archived') =>
    void action.run(async () => {
      await apiJson(`/api/catalogue/dishes/${dish?.id}/status`, 'POST', { status });
      await refresh();
      onClose();
    });
  const issues = action.issues;

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={!edit} className="flex flex-col gap-4">
        <Notice>{notice}</Notice>
        <TextField
          label={c.dish.name}
          name="name"
          defaultValue={dish?.name}
          required
          error={issues.name}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={c.dish.code}
            name="code"
            defaultValue={dish?.code}
            description={c.dish.codeHint}
            required
            error={issues.code}
          />
          <TextField
            label={c.dish.basePax}
            name="basePax"
            type="number"
            min={1}
            max={500}
            defaultValue={dish?.basePax ?? 4}
            required
            error={issues.basePax}
          />
          <TextField
            label={c.dish.time}
            name="time"
            type="number"
            min={0}
            defaultValue={dish?.cookingTimeMin ?? ''}
            error={issues.cookingTimeMin}
          />
          <TextField
            label={c.dish.temperature}
            name="temperature"
            type="number"
            defaultValue={dish?.temperatureC ?? ''}
            error={issues.temperatureC}
          />
          <TextField
            label={c.dish.portion}
            name="portion"
            type="number"
            min={0}
            step="any"
            defaultValue={dish?.portionSize ?? ''}
            error={issues.portionSize}
          />
          <SelectField
            label={c.dish.portionUnit}
            name="portionUnit"
            defaultValue={dish?.portionUnitId ?? ''}
            options={[{ value: '', label: c.dish.none }, ...unitOptions]}
            error={issues.portionUnitId}
          />
        </div>

        <h3 className="font-display text-lg font-semibold">{c.dish.lines}</h3>
        {lines.length === 0 ? <p className="text-text-muted">{c.dish.noLines}</p> : null}
        <ol className="flex flex-col gap-4">
          {lines.map((line, i) => (
            <li key={line.key} className="flex flex-col gap-2 rounded-md border border-border p-3">
              <SelectField
                label={`${c.dish.ingredient} ${i + 1}`}
                value={line.ingredientId}
                onChange={(e) => {
                  const picked = ingredients.find((x) => x.id === e.target.value);
                  change(line.key, {
                    ingredientId: e.target.value,
                    ...(picked ? { unitId: picked.defaultUnitId } : {}),
                  });
                }}
                options={optionsFor(line)}
                error={issues[`lines.${i}.ingredientId`]}
              />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label={c.dish.quantity}
                  type="number"
                  min={0}
                  step="any"
                  value={line.quantity}
                  onChange={(e) =>
                    change(line.key, {
                      quantity: e.target.value === '' ? '' : Number(e.target.value),
                    })
                  }
                  required
                  error={issues[`lines.${i}.quantity`]}
                />
                <SelectField
                  label={c.dish.unit}
                  value={line.unitId}
                  onChange={(e) => change(line.key, { unitId: e.target.value })}
                  options={unitOptions}
                  error={issues[`lines.${i}.unitId`]}
                />
              </div>
              <TextField
                label={c.dish.mise}
                value={line.miseEnPlace ?? ''}
                onChange={(e) => change(line.key, { miseEnPlace: e.target.value })}
                error={issues[`lines.${i}.miseEnPlace`]}
              />
              {edit ? (
                <Button
                  variant="ghost"
                  onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}
                >
                  {c.dish.removeLine}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
        {edit ? (
          <>
            <Button variant="secondary" onClick={addLine} disabled={ingredients.length === 0}>
              <Plus aria-hidden className="size-4" />
              {c.dish.addLine}
            </Button>
            <Problem>{action.error}</Problem>
            <Button type="submit" size="lg" wide loading={action.busy}>
              {c.save}
            </Button>
            {dish ? (
              <div className="flex flex-col gap-2 border-t border-border pt-4">
                {dish.status === 'active' ? (
                  <>
                    <p className="text-sm text-text-muted">{c.dish.archiveNote}</p>
                    <Button
                      variant="ghost"
                      disabled={action.busy}
                      onClick={() => setStatus('archived')}
                    >
                      {c.archive}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={action.busy}
                    onClick={() => setStatus('active')}
                  >
                    {c.restore}
                  </Button>
                )}
              </div>
            ) : null}
          </>
        ) : null}
      </fieldset>
    </form>
  );
}
