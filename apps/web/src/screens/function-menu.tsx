// A function's menu, built from the Catalogue (Phase 24; Kishan, 24 Dec 2026): dishes chosen
// course by course with the practical planner's own panel, a line in words for what the Catalogue
// does not hold, and for how many guests a line is cooked when that is not all of them. It reads as
// the menu will: course by course, a line a dish; a line is changed in a sheet of its own (Phase 25).
import { Badge, Button, IconButton, SelectField, Sheet, Switch, TextField } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { apiJson } from '../api.ts';
import { fn } from '../messages-functions.ts';
import { DishSheet } from './catalogue.tsx';
import { DishPanel, type Course, type DishRow } from './planner.tsx';

export interface MenuLine {
  name: string;
  dishId: string | null;
  courseId: string | null;
  course?: string | null;
  pax: number | null;
}

/** The lines under their courses, in the order given; lines with no course come last. */
const byCourse = <T extends MenuLine>(lines: T[]) => {
  const groups: { courseId: string | null; course: string | null; lines: T[] }[] = [];
  for (const line of lines) {
    const group = groups.find((g) => g.courseId === line.courseId);
    if (group) group.lines.push(line);
    else groups.push({ courseId: line.courseId, course: line.course ?? null, lines: [line] });
  }
  return groups;
};

/** The menu as a person on the function reads it: course by course. */
export function MenuList({ lines }: { lines: MenuLine[] }) {
  const m = fn.menu;
  return (
    <div className="flex flex-col gap-3">
      {byCourse(lines).map((g) => (
        <div key={g.courseId ?? ''}>
          {g.course ? <h3 className="text-sm font-semibold text-text-muted">{g.course}</h3> : null}
          <ul className="list-disc pl-5">
            {g.lines.map((line, i) => (
              // A dish may be written twice on a menu.
              // oxlint-disable-next-line react/no-array-index-key
              <li key={`${i}-${line.name}`}>
                {line.name}
                {line.pax === null ? null : (
                  <span className="text-text-muted"> · {m.forGuests(line.pax)}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** One line of the menu, to change: for how many, under which course, its recipe, its words. */
function LineSheet({
  line,
  pax,
  courses,
  onChange,
  onRemove,
  onRecipe,
  onCatalogue,
  onClose,
}: {
  line: MenuLine;
  pax: number | null;
  courses: { value: string; label: string }[];
  onChange: (patch: Partial<MenuLine>) => void;
  onRemove: () => void;
  onRecipe: (() => void) | undefined;
  onCatalogue: () => void;
  onClose: () => void;
}) {
  const m = fn.menu;
  const [some, setSome] = useState(line.pax !== null);
  // Taken when the sheet closes: a name emptied, or half written over, leaves the line as it was.
  const [name, setName] = useState(line.name);
  const finish = (then: () => void) => {
    if (line.dishId === null && name.trim() && name.trim() !== line.name)
      onChange({ name: name.trim() });
    then();
  };
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : finish(onClose))} title={line.name}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          finish(onClose);
        }}
      >
        {line.dishId === null ? (
          <>
            <TextField
              label={m.name}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="text-sm text-text-muted">{m.wordsNote}</p>
            <Button variant="secondary" className="self-start" onClick={() => finish(onCatalogue)}>
              {m.toCatalogue}
            </Button>
          </>
        ) : null}
        <div className="flex flex-col gap-2">
          <Switch
            label={pax === null ? m.forAll : `${m.forAll} (${pax})`}
            checked={!some}
            onCheckedChange={(all) => {
              setSome(!all);
              if (all) onChange({ pax: null });
            }}
          />
          {some ? (
            <TextField
              label={m.pax}
              description={m.paxHint}
              inputMode="numeric"
              autoFocus
              value={line.pax ?? ''}
              onChange={(e) => {
                const typed = Number(e.target.value.replace(/\D/g, '').slice(0, 5));
                onChange({ pax: typed >= 1 ? typed : null });
              }}
            />
          ) : null}
        </div>
        <SelectField
          label={m.course}
          value={line.courseId ?? ''}
          options={courses}
          onChange={(e) => onChange({ courseId: e.target.value || null })}
        />
        {onRecipe ? (
          <Button variant="secondary" className="self-start" onClick={onRecipe}>
            {m.openRecipe}
          </Button>
        ) : null}
        <Button type="submit" wide>
          {m.done}
        </Button>
        <Button variant="ghost" wide onClick={onRemove}>
          <Trash2 aria-hidden className="size-4" />
          {m.removeShort}
        </Button>
      </form>
    </Sheet>
  );
}

export function MenuEditor({
  lines,
  onChange,
  pax,
  canEditCatalogue,
  readOnly,
  error,
}: {
  lines: MenuLine[];
  onChange: (lines: MenuLine[]) => void;
  /** The guests expected: what a line is cooked for unless it says otherwise. */
  pax: number | null;
  canEditCatalogue: boolean;
  readOnly: boolean;
  error?: string | undefined;
}) {
  const m = fn.menu;
  const queryClient = useQueryClient();
  const dishes = useQuery({
    queryKey: ['catalogue', 'dishes', '', false],
    queryFn: () => apiJson<DishRow[]>('/api/catalogue/dishes'),
    enabled: !readOnly,
  });
  const courses = useQuery({
    queryKey: ['catalogue', 'courses'],
    queryFn: () => apiJson<Course[]>('/api/catalogue/courses'),
    staleTime: 600_000,
    enabled: !readOnly,
  });
  const [courseId, setCourseId] = useState('');
  /** The panel is open: for a course, and in place of a line that was only words. */
  const [picking, setPicking] = useState<{ courseId: string | null; instead?: number }>();
  const [editing, setEditing] = useState<number>();
  const [recipeOf, setRecipeOf] = useState<string>();
  const list = courses.data ?? [];
  const offered = list.filter(
    (c) => c.isOffered && list.find((x) => x.id === c.parentId)?.isOffered !== false,
  );
  const nameOf = (id: string | null) => {
    const c = list.find((x) => x.id === id);
    const parent = list.find((x) => x.id === c?.parentId);
    return c ? (parent ? `${parent.name} · ${c.name}` : c.name) : null;
  };
  // Shown course by course in serving order, as it is saved and printed.
  const order = (id: string | null) => {
    const at = list.findIndex((c) => c.id === id);
    return at === -1 ? list.length : at;
  };
  const shown = lines
    .map((line, index) => ({ ...line, index, course: nameOf(line.courseId) ?? line.course }))
    .toSorted((x, y) => order(x.courseId) - order(y.courseId) || x.index - y.index);
  const room = 80 - lines.length;
  if (readOnly) return lines.length === 0 ? <p>—</p> : <MenuList lines={shown} />;
  const own = lines.filter((line) => line.pax !== null).length;
  const line = editing === undefined ? undefined : lines[editing];
  const remove = (index: number) => {
    setEditing(undefined);
    onChange(lines.filter((_, i) => i !== index));
  };
  /** New lines at the end; the first of them takes the place of the line it was chosen for. */
  const add = (added: MenuLine[]) => {
    const at = picking?.instead;
    const [first, ...rest] = added;
    onChange(
      at === undefined || !first
        ? [...lines, ...added]
        : [
            ...lines.map((x, i) =>
              i === at ? { ...first, courseId: x.courseId ?? first.courseId, pax: x.pax } : x,
            ),
            ...rest,
          ],
    );
    setPicking(undefined);
  };
  const dishLines = (chosen: { dishId: string; courseId: string | null }[]): MenuLine[] => {
    const all = queryClient.getQueryData<DishRow[]>(['catalogue', 'dishes', '', false]);
    return chosen.map((x) => ({
      // A dish made in the panel is not in this render's list yet: the server gives
      // the line the Catalogue's name whatever is sent.
      name: (all ?? dishes.data ?? []).find((d) => d.id === x.dishId)?.name ?? m.newDish,
      dishId: x.dishId,
      courseId: x.courseId,
      pax: null,
    }));
  };
  return (
    <div className="flex flex-col gap-4 sm:col-span-2">
      {lines.length === 0 ? (
        <p className="text-text-muted">{m.empty}</p>
      ) : (
        <div>
          <p className="font-medium">{m.summary(lines.length, own, pax)}</p>
          {own > 0 ? <p className="text-sm text-text-muted">{m.summaryHint}</p> : null}
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-x-6 gap-y-4 lg:grid-cols-2">
        {byCourse(shown).map((g) => (
          <section key={g.courseId ?? ''} className="min-w-0">
            <div className="flex items-center justify-between gap-2 border-b border-border">
              <h3 className="font-display font-semibold">{g.course ?? m.noCourse}</h3>
              <IconButton
                label={m.addTo(g.course ?? m.noCourse)}
                disabled={room <= 0 || !dishes.data}
                onClick={() => setPicking({ courseId: g.courseId })}
              >
                <Plus aria-hidden className="size-5" />
              </IconButton>
            </div>
            <ul>
              {g.lines.map((x) => {
                const dish = dishes.data?.find((d) => d.id === x.dishId);
                const over = x.pax !== null && pax !== null && x.pax > pax;
                return (
                  <li key={x.index} className="flex min-h-11 items-center">
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 py-1">
                      <span className="font-medium">{x.name}</span>
                      {x.pax === null ? null : (
                        <Badge tone={over ? 'warning' : 'accent'}>
                          {over ? m.more(x.pax, pax) : m.forGuests(x.pax)}
                        </Badge>
                      )}
                      {x.dishId === null ? (
                        <Badge tone="neutral">{m.inWords}</Badge>
                      ) : dish?.recipe === 'no_lines' ? (
                        <Badge tone="warning">{m.noRecipe}</Badge>
                      ) : null}
                    </span>
                    <IconButton label={m.change(x.name)} onClick={() => setEditing(x.index)}>
                      <Pencil aria-hidden className="size-4" />
                    </IconButton>
                    <IconButton label={m.remove(x.name)} onClick={() => remove(x.index)}>
                      <Trash2 aria-hidden className="size-4" />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-end gap-2">
          <SelectField
            className="min-w-48 flex-1 sm:max-w-xs"
            label={m.course}
            value={courseId}
            onChange={(e) => setCourseId(e.target.value)}
            options={[
              { value: '', label: m.anyCourse },
              ...offered.map((c) => ({ value: c.id, label: nameOf(c.id) ?? c.name })),
            ]}
          />
          <Button
            variant="secondary"
            className="min-h-12"
            disabled={room <= 0 || !dishes.data}
            onClick={() => setPicking({ courseId: courseId || null })}
          >
            <Plus aria-hidden className="size-4" />
            {m.addDishes}
          </Button>
        </div>
        <p className="text-sm text-text-muted">{m.addHint}</p>
      </div>
      {line && editing !== undefined ? (
        <LineSheet
          line={line}
          pax={pax}
          courses={[
            { value: '', label: m.noCourse },
            ...list
              .filter((c) => offered.includes(c) || c.id === line.courseId)
              .map((c) => ({ value: c.id, label: nameOf(c.id) ?? c.name })),
          ]}
          onChange={(patch) =>
            onChange(lines.map((x, i) => (i === editing ? { ...x, ...patch } : x)))
          }
          onRemove={() => remove(editing)}
          onRecipe={
            line.dishId && canEditCatalogue
              ? () => {
                  setRecipeOf(line.dishId ?? undefined);
                  setEditing(undefined);
                }
              : undefined
          }
          onCatalogue={() => {
            setPicking({ courseId: line.courseId, instead: editing });
            setEditing(undefined);
          }}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {picking && dishes.data ? (
        <DishPanel
          courseId={picking.courseId}
          courseName={nameOf(picking.courseId) ?? m.anyCourse}
          courses={list}
          dishes={dishes.data.filter((d) => d.kind !== 'activity')}
          onMenu={lines.flatMap((x) => (x.dishId ? [x.dishId] : []))}
          room={picking.instead === undefined ? room : room + 1}
          pax={pax}
          canCreate={canEditCatalogue}
          {...(picking.instead === undefined
            ? {
                onWords: (name: string, chosen: { dishId: string; courseId: string | null }[]) =>
                  add([
                    ...dishLines(chosen),
                    { name, dishId: null, courseId: picking.courseId, pax: null },
                  ]),
              }
            : { initialSearch: lines[picking.instead]?.name ?? '' })}
          onClose={() => setPicking(undefined)}
          onAdd={(chosen) => add(dishLines(chosen))}
        />
      ) : null}
      {recipeOf ? (
        <DishSheet
          id={recipeOf}
          edit={canEditCatalogue}
          onClose={() => {
            setRecipeOf(undefined);
            void queryClient.invalidateQueries({ queryKey: ['catalogue', 'dishes'] });
          }}
        />
      ) : null}
    </div>
  );
}
