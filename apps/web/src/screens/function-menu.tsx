// A function's menu, built from the Catalogue (Phase 24; Kishan, 24 Dec 2026): dishes chosen
// course by course with the practical planner's own panel, a line in words for what the Catalogue
// does not hold, and for how many guests a line is cooked when that is not all of them.
import { Badge, Button, SelectField, TextField } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
  /** The most guests expected: what a line is cooked for unless it says otherwise. */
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
  const [picking, setPicking] = useState(false);
  const [words, setWords] = useState('');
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
  const set = (index: number, patch: Partial<MenuLine>) =>
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const addWords = () => {
    const name = words.trim();
    if (!name || room <= 0) return;
    onChange([...lines, { name, dishId: null, courseId: courseId || null, pax: null }]);
    setWords('');
  };
  if (readOnly) return lines.length === 0 ? <p>—</p> : <MenuList lines={shown} />;
  return (
    <div className="flex flex-col gap-4 sm:col-span-2">
      {lines.length === 0 ? <p className="text-text-muted">{m.empty}</p> : null}
      {byCourse(shown).map((g) => (
        <div key={g.courseId ?? ''} className="flex flex-col">
          <h3 className="text-sm font-semibold text-text-muted">{g.course ?? m.noCourse}</h3>
          <ul className="flex flex-col divide-y divide-border">
            {g.lines.map((line) => {
              const dish = dishes.data?.find((d) => d.id === line.dishId);
              return (
                <li key={line.index} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="min-w-40 flex-1 font-medium">{line.name}</span>
                  {line.dishId === null ? (
                    <Badge tone="neutral">{m.inWords}</Badge>
                  ) : dish && canEditCatalogue ? (
                    <button
                      type="button"
                      className="rounded-pill"
                      aria-label={m.recipeOf(line.name)}
                      onClick={() => setRecipeOf(dish.id)}
                    >
                      <Badge tone={dish.recipe === 'no_lines' ? 'warning' : 'success'}>
                        {dish.recipe === 'no_lines' ? m.noRecipe : m.recipe}
                      </Badge>
                    </button>
                  ) : (
                    <Badge tone={dish?.recipe === 'no_lines' ? 'warning' : 'success'}>
                      {dish?.recipe === 'no_lines' ? m.noRecipe : m.recipe}
                    </Badge>
                  )}
                  <TextField
                    className="w-28"
                    label={
                      <>
                        {m.pax}
                        <span className="sr-only">{m.paxOf(line.name)}</span>
                      </>
                    }
                    inputMode="numeric"
                    placeholder={pax === null ? m.all : String(pax)}
                    value={line.pax ?? ''}
                    onChange={(e) => {
                      const typed = Number(e.target.value.replace(/\D/g, '').slice(0, 5));
                      set(line.index, { pax: typed >= 1 ? typed : null });
                    }}
                  />
                  <Button
                    variant="ghost"
                    aria-label={m.remove(line.name)}
                    onClick={() => onChange(lines.filter((_, i) => i !== line.index))}
                  >
                    ×
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <SelectField
          className="min-w-48 flex-1"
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
          disabled={room <= 0 || !dishes.data}
          onClick={() => setPicking(true)}
        >
          {m.addDishes}
        </Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <TextField
          className="min-w-48 flex-1"
          label={m.words}
          description={m.wordsHint}
          maxLength={120}
          value={words}
          onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            // Enter adds the line: it must not save the whole form.
            e.preventDefault();
            addWords();
          }}
        />
        <Button variant="secondary" disabled={!words.trim() || room <= 0} onClick={addWords}>
          {m.addWords}
        </Button>
      </div>
      {picking && dishes.data ? (
        <DishPanel
          courseId={courseId || null}
          courseName={nameOf(courseId || null) ?? m.anyCourse}
          courses={list}
          dishes={dishes.data.filter((d) => d.kind !== 'activity')}
          onMenu={lines.flatMap((line) => (line.dishId ? [line.dishId] : []))}
          room={room}
          pax={pax}
          canCreate={canEditCatalogue}
          onClose={() => setPicking(false)}
          onAdd={(added) => {
            const all = queryClient.getQueryData<DishRow[]>(['catalogue', 'dishes', '', false]);
            onChange([
              ...lines,
              ...added.map((x) => ({
                // A dish made in the panel is not in this render's list yet: the server gives
                // the line the Catalogue's name whatever is sent.
                name: (all ?? dishes.data).find((d) => d.id === x.dishId)?.name ?? m.newDish,
                dishId: x.dishId,
                courseId: x.courseId,
                pax: null,
              })),
            ]);
            setPicking(false);
          }}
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
