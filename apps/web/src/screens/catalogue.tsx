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
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, FileUp, Plus } from 'lucide-react';
import {
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { catalogueFiles, LIMITS, workbook, type CatalogueExport } from '../catalogue-excel.ts';
import { download, MAX_FILE_BYTES, readWorkbook, today } from '../excel.ts';
import { ListStates } from '../list-states.tsx';
import { apiJson, can, field, type Bootstrap, type Me } from '../api.ts';
import { c } from '../messages-catalogue.ts';
import { r } from '../messages-records.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { Requests } from './requests.tsx';
import { Courses } from './courses.tsx';
import { dateLabel } from '../dates.ts';
import { formatQuantity, formatRupees, rupeesToPaise } from '@praxis/shared';

interface Unit {
  id: string;
  code: string;
  name: string;
  dimension: string;
}
interface Rate {
  pricePaise: number;
  quantity: number;
  unitId: string;
  setAt: string;
}
interface Ingredient {
  id: string;
  name: string;
  aliases: string[];
  defaultUnitId: string;
  category: string | null;
  kind?: string;
  status: string;
  usedBy: number;
  /** The college's current rate (Phase 15b). */
  rate: Rate | null;
}
interface DishSummary {
  id: string;
  code: string;
  name: string;
  kind?: string;
  basePax: number;
  status: string;
  lines: number;
  courseId: string | null;
  /** How far its recipe is from ready (Phase 15c). */
  recipe: 'complete' | 'no_lines' | 'no_method';
  /** Its ingredients with no college rate yet. */
  unrated: number;
}
/** A college's course, in serving order; one below another names it (Phase 15c). */
interface Course {
  id: string;
  name: string;
  parentId: string | null;
  isOffered: boolean;
}
const coursesQuery = {
  queryKey: ['catalogue', 'courses'],
  queryFn: () => apiJson<Course[]>('/api/catalogue/courses'),
  staleTime: 600_000,
};
/** "Beverages · Hot" for a course below another. */
const courseName = (courses: Course[] | undefined, id: string | null) => {
  const course = courses?.find((x) => x.id === id);
  if (!course) return null;
  const parent = courses?.find((x) => x.id === course.parentId);
  return parent ? `${parent.name} · ${course.name}` : course.name;
};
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
  kind?: string;
  basePax: number;
  cookingTimeMin: number | null;
  temperatureC: number | null;
  portionSize: number | null;
  portionUnitId: string | null;
  status: string;
  lines: DishLine[];
  courseId: string | null;
  method: string;
  prepTimeMin: number | null;
  /** The version a save is made from (audit A23). */
  updatedAt: string;
}

const unitsQuery = {
  queryKey: ['catalogue', 'units'],
  queryFn: () => apiJson<Unit[]>('/api/catalogue/units'),
  staleTime: 600_000,
};
/** The first free code for a course: its first three letters and a number, such as SOU-03. */
async function freeCode(label: string): Promise<string> {
  const prefix =
    label
      .replaceAll(/[^A-Za-z]/g, '')
      .slice(0, 3)
      .toUpperCase() || 'DSH';
  const taken = new Set(
    (await apiJson<DishSummary[]>('/api/catalogue/dishes?archived=include')).map((d) =>
      d.code.toUpperCase(),
    ),
  );
  for (let n = 1; n < 1000; n += 1) {
    const code = `${prefix}-${String(n).padStart(2, '0')}`;
    if (!taken.has(code)) return code;
  }
  return `${prefix}-${Date.now() % 100_000}`;
}

const listUrl = (kind: string, q: string, archived: boolean) => {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (archived) params.set('archived', 'include');
  const query = params.toString();
  return `/api/catalogue/${kind}${query ? `?${query}` : ''}`;
};

export default function CatalogueScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const [tab, setTab] = useState('dishes');
  const [excel, setExcel] = useState(false);
  const edit = can(me, 'catalogue.edit');
  if (!can(me, 'catalogue.read')) {
    return (
      <Shell data={data} me={me} active="catalogue">
        <PageHeader title={c.title} />
        <NoPermissionState title={c.noPermission} />
      </Shell>
    );
  }
  return (
    <Shell data={data} me={me} active="catalogue">
      <PageHeader title={c.title}>{edit ? c.lead : `${c.lead} ${c.readOnly}`}</PageHeader>
      {edit ? (
        <div className="mb-4 flex justify-end">
          <Button variant="secondary" onClick={() => setExcel(true)}>
            <FileSpreadsheet aria-hidden className="size-4" />
            {c.excel.open}
          </Button>
        </div>
      ) : null}
      {excel ? <ExcelSheet onClose={() => setExcel(false)} /> : null}
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'dishes', label: c.dishes, content: <Dishes edit={edit} /> },
          { value: 'ingredients', label: c.ingredients, content: <Ingredients edit={edit} /> },
          ...(edit ? [{ value: 'requests', label: r.requests.tab, content: <Requests /> }] : []),
          {
            value: 'courses',
            label: c.courses.tab,
            content: <Courses manage={can(me, 'catalogue.courses')} />,
          },
        ]}
      />
    </Shell>
  );
}

interface ImportReport {
  ingredients: { created: number; updated: number; existing: number };
  dishes: { created: number; updated: number; existing: number };
  problems: { file: 'ingredients' | 'dishes'; line: number; message: string }[];
}

const changes = (result: ImportReport) =>
  result.ingredients.created +
  result.ingredients.updated +
  result.dishes.created +
  result.dishes.updated;

/** Template, export and import in Excel. The check writes nothing; the import needs a fresh check. */
function ExcelSheet({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const units = useQuery(unitsQuery);
  const [chosen, setChosen] = useState<{ name: string; files: Record<string, string> }>();
  const [update, setUpdate] = useState(false);
  const [report, setReport] = useState<ImportReport>();
  const [done, setDone] = useState<ImportReport>();
  const picker = useRef<HTMLInputElement>(null);
  const x = c.excel;

  const template = () =>
    void action.run(() =>
      download(workbook({ ingredients: [], dishes: [] }, units.data ?? []), x.templateFile),
    );
  const exportNow = () =>
    void action.run(async () => {
      const data = await apiJson<CatalogueExport>('/api/catalogue/export');
      await download(workbook(data, units.data ?? []), x.exportFile(today()));
    });
  async function choose(file: File) {
    setChosen(undefined);
    setReport(undefined);
    setDone(undefined);
    action.setError(undefined);
    if (file.size > MAX_FILE_BYTES) return action.setError(x.tooBig);
    const sheets = await readWorkbook(file).catch(() => undefined);
    if (!sheets) return action.setError(x.notExcel);
    const files = catalogueFiles(sheets);
    if (!files.ingredients && !files.dishes) return action.setError(x.noSheets);
    // Characters, then bytes as sent: names in Devanagari take 3 bytes a letter.
    if (
      (files.ingredients?.length ?? 0) > LIMITS.ingredients ||
      (files.dishes?.length ?? 0) > LIMITS.dishes ||
      new TextEncoder().encode(JSON.stringify(files)).length > LIMITS.bytes
    )
      return action.setError(x.tooBig);
    setChosen({ name: file.name, files });
  }
  const send = (url: string) => apiJson<ImportReport>(url, 'POST', { ...chosen?.files, update });
  const check = () =>
    void action.run(async () => {
      setDone(undefined);
      setReport(await send('/api/catalogue/import/check'));
    });
  const importNow = () =>
    void action.run(async () => {
      setDone(await send('/api/catalogue/import'));
      setReport(undefined);
      await queryClient.invalidateQueries({ queryKey: ['catalogue'] });
    });

  const summary = (result: ImportReport) => (
    <>
      <p>{x.counts(x.ingredientsSheet, result.ingredients)}</p>
      <p>{x.counts(x.dishesSheet, result.dishes)}</p>
    </>
  );

  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={x.title}
      description={x.lead}
    >
      <div className="flex flex-col gap-4">
        {/* The template and the export list the unit codes, so they wait for the units. */}
        {units.error ? (
          <ErrorState
            title={navigator.onLine ? c.unreachable : t.app.offlineAction}
            onRetry={() => void units.refetch()}
            retryLabel={t.app.retry}
          />
        ) : null}
        <div className="flex flex-col gap-1">
          <Button variant="secondary" onClick={template} disabled={!units.data}>
            <Download aria-hidden className="size-4" />
            {x.template}
          </Button>
          <p className="text-sm text-text-muted">{x.templateHint}</p>
        </div>
        <div className="flex flex-col gap-1">
          <Button variant="secondary" onClick={exportNow} disabled={!units.data}>
            <Download aria-hidden className="size-4" />
            {x.export}
          </Button>
          <p className="text-sm text-text-muted">{x.exportHint}</p>
        </div>
        <hr className="border-border" />
        <input
          ref={picker}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void choose(file);
          }}
        />
        <Button variant="secondary" onClick={() => picker.current?.click()}>
          <FileUp aria-hidden className="size-4" />
          {x.choose}
        </Button>
        {chosen ? <p className="text-sm font-medium">{x.chosen(chosen.name)}</p> : null}
        <div>
          <Switch
            label={x.update}
            checked={update}
            onCheckedChange={(next) => {
              setUpdate(next);
              setReport(undefined);
            }}
          />
          <p className="text-sm text-text-muted">{x.updateHint}</p>
        </div>
        <Problem>{action.error}</Problem>
        <Button onClick={check} loading={action.busy && !report} disabled={!chosen}>
          {x.check}
        </Button>

        {done ? (
          <div
            role="status"
            className="rounded-md bg-success-soft px-4 py-3 text-sm font-medium text-success"
          >
            <p className="font-semibold">{x.doneTitle}</p>
            {summary(done)}
          </div>
        ) : null}

        {report ? (
          <section aria-labelledby="excel-report" className="flex flex-col gap-3">
            <h3 id="excel-report" className="font-display text-lg font-semibold">
              {x.reportTitle}
            </h3>
            <div className="text-sm">{summary(report)}</div>
            {report.problems.length > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm font-semibold text-danger">
                  {x.problems(report.problems.length)}
                </p>
                <ul className="flex flex-col gap-1 text-sm">
                  {report.problems.map((p) => (
                    <li key={`${p.file}-${p.line}-${p.message}`}>
                      <span className="font-medium">
                        {x.row(
                          p.file === 'ingredients' ? x.ingredientsSheet : x.dishesSheet,
                          p.line,
                        )}
                      </span>
                      {`: ${p.message}`}
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-text-muted">{x.problemsNote}</p>
              </div>
            ) : null}
            {changes(report) > 0 ? (
              <Button size="lg" wide loading={action.busy} onClick={importNow}>
                {x.importNow(changes(report))}
              </Button>
            ) : (
              <p className="text-sm text-text-muted">{x.nothing}</p>
            )}
          </section>
        ) : null}
      </div>
      {recheck.sheet}
    </Sheet>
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
        {archived ? null : action}
      </div>
      {archived ? <p className="text-sm text-text-muted">{c.archivedNote}</p> : null}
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
    select: (rows: Ingredient[]) => (archived ? rows.filter((x) => x.status === 'archived') : rows),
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
        labels={c}
        query={list}
        searching={q.trim() !== ''}
        empty={
          archived ? (
            <EmptyState title={c.noArchived}>{c.noArchivedHint}</EmptyState>
          ) : (
            <EmptyState title={c.ingredient.emptyTitle} action={add}>
              {c.ingredient.empty}
            </EmptyState>
          )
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
                        {[
                          x.aliases.join(', '),
                          unitCode(x.defaultUnitId),
                          x.category,
                          x.rate
                            ? c.ingredient.rate.short(
                                `${formatRupees(x.rate.pricePaise)} / ${formatQuantity(x.rate.quantity)} ${unitCode(x.rate.unitId)}`,
                              )
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {x.kind === 'material' ? (
                      <Badge tone="neutral">{c.kinds.materialBadge}</Badge>
                    ) : null}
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
      kind: field(form, 'kind') || 'ingredient',
    };
    // Only what was changed here is sent: the list may be older than a colleague's change to
    // the rest, which a whole copy would undo (audit A63).
    const was: Record<string, unknown> = ingredient
      ? { ...ingredient, kind: ingredient.kind ?? 'ingredient' }
      : {};
    const changed = Object.fromEntries(
      Object.entries(body).filter(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(was[key]),
      ),
    );
    void action.run(async () => {
      if (ingredient && Object.keys(changed).length > 0)
        await apiJson(`/api/catalogue/ingredients/${ingredient.id}`, 'PATCH', changed);
      else if (!ingredient) await apiJson('/api/catalogue/ingredients', 'POST', body);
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
        <SelectField
          label={c.kinds.label}
          name="kind"
          defaultValue={ingredient?.kind ?? 'ingredient'}
          options={[
            { value: 'ingredient', label: c.kinds.ingredient },
            { value: 'material', label: c.kinds.material },
          ]}
          error={action.issues.kind}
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
      {ingredient && ingredient.status === 'active' ? (
        <CollegeRate ingredient={ingredient} units={units} />
      ) : null}
    </>
  );
}

const day = (iso: string) => dateLabel(iso.slice(0, 10));

/** Who saved a shared recipe, and when (Phase 15c). Every save is kept. */
function RecipeHistory({ dishId, activity }: { dishId: string; activity: boolean }) {
  const history = useQuery({
    queryKey: ['catalogue', 'revisions', dishId],
    queryFn: () =>
      apiJson<{ at: string; by: string | null; lines: number; method: boolean }[]>(
        `/api/catalogue/dishes/${dishId}/revisions`,
      ),
  });
  if (!history.data || history.data.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">{c.dish.history}</summary>
      <ul className="flex flex-col gap-1 text-text-muted">
        {history.data.map((h) => (
          <li key={h.at}>
            {(activity ? c.activity.historyRow : c.dish.historyRow)(
              day(h.at),
              h.by ?? c.dish.byPlatform,
              h.lines,
              h.method,
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The college's rate for an ingredient (Phase 15b): a price for a pack. Setting one adds it; the
 * earlier ones stay as history. Sheets copy the rate when they are made, so a new rate changes
 * only sheets made after it.
 */
function CollegeRate({ ingredient, units }: { ingredient: Ingredient; units: Unit[] }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [saved, setSaved] = useState(false);
  // What the form itself finds wrong, before asking the server.
  const [problems, setProblems] = useState<Record<string, string>>({});
  const issue = (key: string) => problems[key] ?? action.issues[key];
  const kind = units.find((u) => u.id === ingredient.defaultUnitId)?.dimension;
  const same = units.filter((u) => u.dimension === kind);
  const code = (id: string) => units.find((u) => u.id === id)?.code ?? '';
  const show = (rate: { pricePaise: number; quantity: number; unitId: string }) =>
    `${formatRupees(rate.pricePaise)} ${r.costing.per} ${formatQuantity(rate.quantity)} ${code(rate.unitId)}`;
  const history = useQuery({
    queryKey: ['catalogue', 'rates', ingredient.id],
    queryFn: () =>
      apiJson<(Rate & { setBy: string })[]>(`/api/catalogue/ingredients/${ingredient.id}/rates`),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const pricePaise = rupeesToPaise(field(form, 'price'));
    const quantity = Number(field(form, 'pack'));
    const found: Record<string, string> = {};
    if (pricePaise === null) found.pricePaise = c.ingredient.rate.priceNeeded;
    if (!(quantity >= 0.001 && quantity <= 999_999)) found.quantity = c.ingredient.rate.packNeeded;
    setProblems(found);
    setSaved(false);
    if (Object.keys(found).length > 0) return;
    void action.run(async () => {
      await apiJson(`/api/catalogue/ingredients/${ingredient.id}/rates`, 'POST', {
        pricePaise,
        quantity,
        unitId: field(form, 'unit'),
      });
      await queryClient.invalidateQueries({ queryKey: ['catalogue'] });
      setSaved(true);
    });
  }

  return (
    <section className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
      <h3 className="font-display text-lg font-semibold">{c.ingredient.rate.title}</h3>
      <p className="text-sm text-text-muted">
        {ingredient.rate
          ? c.ingredient.rate.now(show(ingredient.rate), day(ingredient.rate.setAt))
          : c.ingredient.rate.none}
      </p>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2">
          <TextField
            label={c.ingredient.rate.price}
            name="price"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={ingredient.rate ? String(ingredient.rate.pricePaise / 100) : ''}
            error={issue('pricePaise')}
          />
          <TextField
            label={c.ingredient.rate.forPack}
            name="pack"
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            defaultValue={ingredient.rate ? String(ingredient.rate.quantity) : '1'}
            error={issue('quantity')}
          />
          <SelectField
            label={c.ingredient.rate.unit}
            name="unit"
            defaultValue={ingredient.rate?.unitId ?? ingredient.defaultUnitId}
            options={same.map((u) => ({ value: u.id, label: u.code }))}
            error={issue('unitId')}
          />
        </div>
        <p className="text-sm text-text-muted">{c.ingredient.rate.keepNote}</p>
        <Problem>{action.error}</Problem>
        {saved && !action.busy ? (
          <p role="status" className="text-sm font-semibold text-success">
            {c.ingredient.rate.saved}
          </p>
        ) : null}
        <Button type="submit" variant="secondary" loading={action.busy}>
          {c.ingredient.rate.set}
        </Button>
      </form>
      {history.data && history.data.length > 1 ? (
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">
            {c.ingredient.rate.history}
          </summary>
          <ul className="flex flex-col gap-1 text-text-muted">
            {history.data.slice(1).map((h) => (
              <li key={h.setAt}>{c.ingredient.rate.historyRow(show(h), day(h.setAt), h.setBy)}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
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
    select: (rows: DishSummary[]) =>
      archived ? rows.filter((x) => x.status === 'archived') : rows,
  });
  const courses = useQuery(coursesQuery);
  const add = edit ? (
    <span className="flex flex-wrap gap-2">
      <Button onClick={() => setOpen('new')}>
        <Plus aria-hidden className="size-4" />
        {c.dish.add}
      </Button>
      <Button variant="secondary" onClick={() => setOpen('new-activity')}>
        <Plus aria-hidden className="size-4" />
        {c.activity.add}
      </Button>
    </span>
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
        labels={c}
        query={list}
        searching={q.trim() !== ''}
        empty={
          archived ? (
            <EmptyState title={c.noArchived}>{c.noArchivedHint}</EmptyState>
          ) : (
            <EmptyState title={c.dish.emptyTitle} action={add}>
              {c.dish.empty}
            </EmptyState>
          )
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
                        {[
                          courseName(courses.data, x.courseId),
                          x.code,
                          x.kind === 'activity'
                            ? c.activity.summary(x.basePax, x.lines)
                            : c.dish.summary(x.basePax, x.lines),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {x.kind === 'activity' ? (
                      <Badge tone="neutral">{c.activity.badge}</Badge>
                    ) : null}
                    {x.status === 'archived' ? (
                      <Badge tone="neutral">{c.archived}</Badge>
                    ) : (
                      <Badge tone={x.recipe === 'complete' ? 'success' : 'warning'}>
                        {(x.kind === 'activity' ? c.activity.recipe : c.dish.recipe)[x.recipe]}
                      </Badge>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </ListStates>
      {open ? (
        <DishSheet
          id={open === 'new' || open === 'new-activity' ? undefined : open}
          kind={open === 'new-activity' ? 'activity' : 'dish'}
          edit={edit}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
    </>
  );
}

/** The recipe editor, also opened from the planner to complete a recipe in place (Phase 15d). */
export function DishSheet({
  id,
  kind = 'dish',
  edit,
  onClose,
}: {
  id: string | undefined;
  /** For a new one: a dish or an activity (ADR-0028). */
  kind?: 'dish' | 'activity';
  edit: boolean;
  onClose: () => void;
}) {
  const [opened] = useState(() => Date.now());
  const dish = useQuery({
    queryKey: ['catalogue', 'dish', id],
    queryFn: () => apiJson<Dish>(`/api/catalogue/dishes/${id}`),
    enabled: !!id,
    // Read afresh each time it opens: the form starts from the recipe as it is now, never a copy
    // kept from earlier (audit A23).
    refetchOnMount: 'always',
    // Offline it fails and says so, instead of waiting for ever for the fresh copy.
    networkMode: 'always',
  });
  const units = useQuery(unitsQuery);
  // The form waits for the courses too: opened before them, it would save a dish with none.
  const courses = useQuery(coursesQuery);
  const ingredients = useQuery({
    queryKey: ['catalogue', 'ingredients', '', false],
    queryFn: () => apiJson<Ingredient[]>(listUrl('ingredients', '', false)),
  });
  const ready =
    // Read since it opened: a copy kept from before never stands in when that read fails.
    (!id || (dish.data && dish.dataUpdatedAt >= opened)) &&
    units.data &&
    ingredients.data &&
    courses.data;
  const failed = dish.error ?? units.error ?? ingredients.error ?? courses.error;
  // Escape or the close button with changes not saved asks first (16f acceptance).
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  // Where the keyboard was, to go back to it on "Keep editing".
  const before = useRef<HTMLElement | null>(null);
  const keepEditing = () => {
    setAsking(false);
    const back = before.current;
    setTimeout(() => back?.focus(), 0);
  };
  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (next) return;
        // Escape again while asking means "no, go back" (16f review).
        if (asking) return keepEditing();
        if (!dirty) return onClose();
        before.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setAsking(true);
      }}
      title={id ? (dish.data?.name ?? c.dishes) : kind === 'activity' ? c.activity.add : c.dish.add}
      description={edit ? undefined : c.readOnly}
    >
      {asking ? (
        <div role="alertdialog" aria-label={c.discardAsk} className="flex flex-col gap-3">
          <p>{c.discardAsk}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={onClose}>
              {c.discard}
            </Button>
            <Button autoFocus onClick={keepEditing}>
              {c.keepEditing}
            </Button>
          </div>
        </div>
      ) : null}
      {ready ? (
        <div hidden={asking}>
          <DishForm
            dish={dish.data}
            kind={kind}
            units={units.data}
            ingredients={ingredients.data}
            edit={edit}
            onClose={onClose}
            onDirty={setDirty}
          />
        </div>
      ) : failed ? (
        <ErrorState
          title={navigator.onLine ? c.unreachable : t.app.offlineAction}
          onRetry={() =>
            void Promise.all([
              dish.refetch(),
              units.refetch(),
              ingredients.refetch(),
              courses.refetch(),
            ])
          }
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
  kind: newKind,
  units,
  ingredients: everything,
  edit,
  onClose,
  onDirty,
}: {
  dish: Dish | undefined;
  kind: 'dish' | 'activity';
  units: Unit[];
  ingredients: Ingredient[];
  edit: boolean;
  onClose: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const action = useAction();
  const courses = useQuery(coursesQuery);
  // An activity lists materials and has a procedure, no cooking fields (ADR-0028).
  const activity = (dish?.kind ?? newKind) === 'activity';
  const ingredients = everything.filter(
    (i) => (i.kind ?? 'ingredient') === (activity ? 'material' : 'ingredient'),
  );
  const [notice, setNotice] = useState<string>();
  // The version this form started from, then the one its own save made: a change by someone
  // else in between is refused, never overwritten unseen (audit A23).
  const [version, setVersion] = useState(dish?.updatedAt);
  const [lines, setLines] = useState<(DishLine & { key: number })[]>(() =>
    (dish?.lines ?? []).map((line, key) => ({ ...line, key })),
  );
  const [nextKey, setNextKey] = useState(lines.length);
  // One line open at a time: the rest stay one compact row each (Kishan, 14 Dec 2026).
  const [openLine, setOpenLine] = useState<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const focusWrong = useRef(false);
  // Each row's button, to put the focus back on it when its fields close (review).
  const rowButtons = useRef(new Map<number, HTMLButtonElement>());
  // Where the keyboard goes once a line's fields have gone: its row, or Add when none is left.
  const [focusAfter, setFocusAfter] = useState<{ key: number | undefined } | null>(null);
  useEffect(() => {
    if (!focusAfter) return undefined;
    // After the dialog has handled the focus of the button that went.
    const timer = setTimeout(() => {
      (focusAfter.key === undefined
        ? document.getElementById('add-recipe-line')
        : rowButtons.current.get(focusAfter.key)
      )?.focus();
      setFocusAfter(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [focusAfter]);
  const focusRow = (key: number | undefined) => setFocusAfter({ key });
  const nameOf = (line: DishLine) =>
    everything.find((x) => x.id === line.ingredientId)?.name ?? line.ingredientName ?? '';
  const unitOf = (id: string) => units.find((u) => u.id === id)?.code ?? '';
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
  const change = (key: number, patch: Partial<DishLine>) => {
    onDirty(true);
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };
  const addLine = () => {
    const first = ingredients[0];
    if (!first) return;
    onDirty(true);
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
    setOpenLine(nextKey);
    setNextKey((k) => k + 1);
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      ...(dish ? {} : { kind: activity ? 'activity' : 'dish' }),
      code: field(form, 'code'),
      name: field(form, 'name'),
      basePax: Number(field(form, 'basePax')),
      cookingTimeMin: activity ? null : numberOrNull(field(form, 'time')),
      temperatureC: activity ? null : numberOrNull(field(form, 'temperature')),
      portionSize: activity ? null : numberOrNull(field(form, 'portion')),
      portionUnitId: activity ? null : field(form, 'portionUnit') || null,
      courseId: field(form, 'course') || null,
      prepTimeMin: numberOrNull(field(form, 'prep')),
      method: field(form, 'method'),
      lines: lines.map((l) => ({
        ingredientId: l.ingredientId,
        quantity: Number(l.quantity),
        unitId: l.unitId,
        miseEnPlace: l.miseEnPlace?.trim() ? l.miseEnPlace.trim() : null,
      })),
    };
    void action.run(async () => {
      // Left empty, a new item takes the next free code of its course (Kishan, 15 Dec 2026).
      if (!dish && !body.code.trim())
        body.code = await freeCode(
          courseName(courses.data, body.courseId) ?? (activity ? 'Activity' : 'Dish'),
        );
      if (dish)
        setVersion(
          (
            await apiJson<{ updatedAt: string }>(`/api/catalogue/dishes/${dish.id}`, 'PATCH', {
              ...body,
              updatedAt: version,
            })
          ).updatedAt,
        );
      else await apiJson('/api/catalogue/dishes', 'POST', body);
      await refresh();
      onDirty(false);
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
  // A save refused for a line opens the first such line; the others say they need a fix.
  useEffect(() => {
    const first = lines.findIndex((_, i) =>
      Object.keys(issues).some((k) => k.startsWith(`lines.${i}.`)),
    );
    if (first >= 0) setOpenLine(lines[first]?.key ?? null);
    focusWrong.current = Object.keys(issues).length > 0;
    // Only when a new answer comes: the lines themselves may change after it.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [issues]);
  // Then the keyboard goes to the first field that needs a fix, on the render that shows it
  // (16f acceptance), after the dialog has settled its own focus.
  useEffect(() => {
    if (!focusWrong.current) return undefined;
    const wrong = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!wrong) return undefined;
    const timer = setTimeout(() => {
      focusWrong.current = false;
      wrong.focus();
      wrong.scrollIntoView({ block: 'center' });
    }, 0);
    return () => clearTimeout(timer);
  });

  return (
    <form ref={formRef} onSubmit={submit} onChange={() => onDirty(true)} noValidate>
      <fieldset disabled={!edit} className="flex flex-col gap-4">
        <Notice>{notice}</Notice>
        {edit ? (
          <>
            <TextField
              label={c.dish.name}
              name="name"
              defaultValue={dish?.name}
              required
              error={issues.name}
            />
            <SelectField
              label={c.dish.course}
              name="course"
              defaultValue={dish?.courseId ?? ''}
              options={[
                { value: '', label: c.dish.noCourse },
                ...(courses.data ?? []).map((x) => ({
                  value: x.id,
                  label: `${courseName(courses.data, x.id) ?? x.name}${x.isOffered ? '' : ` (${c.dish.notOffered})`}`,
                })),
              ]}
              error={issues.courseId}
            />
            <div className="grid grid-cols-2 gap-3">
              <TextField
                label={c.dish.code}
                name="code"
                defaultValue={dish?.code}
                description={dish ? c.dish.codeHint : c.dish.codeHintNew}
                required={!!dish}
                error={issues.code}
              />
              <TextField
                label={activity ? c.activity.basePax : c.dish.basePax}
                {...(activity ? { description: c.activity.basePaxHint } : {})}
                name="basePax"
                type="number"
                min={1}
                max={500}
                defaultValue={dish?.basePax ?? 4}
                required
                error={issues.basePax}
              />
              <TextField
                label={c.dish.prep}
                name="prep"
                type="number"
                min={0}
                defaultValue={dish?.prepTimeMin ?? ''}
                error={issues.prepTimeMin}
              />
              {activity ? null : (
                <>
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
                </>
              )}
            </div>
          </>
        ) : (
          // Read only (a student, or staff without the right to edit): the recipe at a glance,
          // not a form of greyed-out fields (Kishan, 14 Dec 2026).
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            {[
              [c.dish.course, courseName(courses.data, dish?.courseId ?? null)],
              [c.dish.code, dish?.code],
              [activity ? c.activity.basePax : c.dish.basePax, dish?.basePax],
              [c.dish.prep, dish?.prepTimeMin],
              ...(activity
                ? []
                : [
                    [c.dish.time, dish?.cookingTimeMin],
                    [c.dish.temperature, dish?.temperatureC],
                    [
                      c.dish.portion,
                      dish?.portionSize == null
                        ? null
                        : `${dish.portionSize} ${dish.portionUnitId ? (units.find((u) => u.id === dish.portionUnitId)?.code ?? '') : ''}`,
                    ],
                  ]),
            ]
              .filter(([, value]) => value !== null && value !== undefined && value !== '')
              .map(([label, value]) => (
                <div key={String(label)}>
                  <dt className="text-text-muted">{label}</dt>
                  <dd className="font-semibold">{value}</dd>
                </div>
              ))}
          </dl>
        )}

        <h3 className="font-display text-lg font-semibold">
          {activity ? c.activity.lines : c.dish.lines}
        </h3>
        {lines.length === 0 ? (
          <p className="text-text-muted">{activity ? c.activity.noLines : c.dish.noLines}</p>
        ) : null}
        {activity && edit && ingredients.length === 0 ? (
          <p className="text-sm text-text-muted">{c.activity.noMaterials}</p>
        ) : null}
        <ol className="flex flex-col divide-y divide-border rounded-md border border-border">
          {lines.map((line, i) => {
            const hasProblem = Object.keys(issues).some((k) => k.startsWith(`lines.${i}.`));
            const open = edit && openLine === line.key;
            const summary = (
              <>
                <span className="w-6 shrink-0 text-sm text-text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{nameOf(line)}</span>
                  {line.miseEnPlace ? (
                    <span className="block truncate text-sm text-text-muted">
                      {line.miseEnPlace}
                    </span>
                  ) : null}
                </span>
                {hasProblem && !open ? (
                  <span className="shrink-0 text-sm font-semibold text-danger">
                    {c.dish.needsFix}
                  </span>
                ) : null}
                <span className="tabular shrink-0 font-semibold">
                  {line.quantity === '' ? '–' : `${line.quantity} ${unitOf(line.unitId)}`}
                </span>
              </>
            );
            return (
              <li key={line.key} className="px-3">
                {edit ? (
                  <button
                    ref={(el) => {
                      if (el) rowButtons.current.set(line.key, el);
                      else rowButtons.current.delete(line.key);
                    }}
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenLine(open ? null : line.key)}
                    className="flex min-h-12 w-full items-center gap-3 py-2 text-left"
                  >
                    {summary}
                  </button>
                ) : (
                  <div className="flex min-h-11 items-center gap-3 py-2">{summary}</div>
                )}
                {open ? (
                  <div className="flex flex-col gap-2 pb-3">
                    <SelectField
                      label={`${activity ? c.activity.material : c.dish.ingredient} ${i + 1}`}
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
                    {activity ? null : (
                      <TextField
                        label={c.dish.mise}
                        value={line.miseEnPlace ?? ''}
                        onChange={(e) => change(line.key, { miseEnPlace: e.target.value })}
                        error={issues[`lines.${i}.miseEnPlace`]}
                      />
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setOpenLine(null);
                          focusRow(line.key);
                        }}
                      >
                        {c.dish.doneLine}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          // Messages are kept by line number: once a line goes they no longer fit.
                          action.setIssues({});
                          setOpenLine(null);
                          focusRow(lines[i + 1]?.key ?? (i > 0 ? lines[i - 1]?.key : undefined));
                          onDirty(true);
                          setLines((all) => all.filter((l) => l.key !== line.key));
                        }}
                      >
                        {c.dish.removeLine}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
        {edit ? (
          <Button
            id="add-recipe-line"
            variant="secondary"
            onClick={addLine}
            disabled={ingredients.length === 0}
          >
            <Plus aria-hidden className="size-4" />
            {activity ? c.activity.addLine : c.dish.addLine}
          </Button>
        ) : null}
        {edit ? (
          <TextAreaField
            label={activity ? c.activity.method : c.dish.method}
            mono={false}
            name="method"
            defaultValue={dish?.method ?? ''}
            description={activity ? c.activity.methodHint : c.dish.methodHint}
            maxLength={20_000}
            error={issues.method}
          />
        ) : dish?.method ? (
          <section className="flex flex-col gap-1">
            <h3 className="font-display text-lg font-semibold">
              {activity ? c.activity.method : c.dish.method}
            </h3>
            <p className="whitespace-pre-wrap">{dish.method}</p>
          </section>
        ) : null}
        {edit ? (
          <>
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
            {dish ? <RecipeHistory dishId={dish.id} activity={activity} /> : null}
          </>
        ) : null}
      </fieldset>
    </form>
  );
}
