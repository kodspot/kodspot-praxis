// The college's courses in serving order (Kishan, 15 Dec 2026): everyone with the catalogue reads
// them; the principal adds, renames, reorders and switches them off, each after a fresh check.
import { Badge, Button, Card, SelectField, Sheet, Switch, TextField } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Problem, useAction, useRecheck } from '../action.tsx';
import { apiJson, changedOnly, field } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { c } from '../messages-catalogue.ts';

export interface Course {
  id: string;
  key: string | null;
  name: string;
  parentId: string | null;
  isOffered: boolean;
}

const k = c.courses;
const queryKey = ['catalogue', 'courses'];

export function Courses({ manage }: { manage: boolean }) {
  const courses = useQuery({
    queryKey,
    queryFn: () => apiJson<Course[]>('/api/catalogue/courses'),
  });
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [editing, setEditing] = useState<Course | 'new'>();
  const list = courses.data ?? [];
  const siblingsOf = (x: Course) => list.filter((y) => y.parentId === x.parentId);
  const move = (x: Course, direction: 'up' | 'down') =>
    void action.run(async () => {
      await apiJson(`/api/catalogue/courses/${x.id}/move`, 'POST', { direction });
      await queryClient.invalidateQueries({ queryKey });
    });

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">
        {k.lead} {manage ? k.caution : k.readOnly}
      </p>
      {manage ? (
        <div className="flex justify-end">
          <Button onClick={() => setEditing('new')}>
            <Plus aria-hidden className="size-4" />
            {k.add}
          </Button>
        </div>
      ) : null}
      <Problem>{action.error}</Problem>
      <ListStates
        query={courses}
        labels={{ noPermission: c.noPermission, loading: k.loading, unreachable: k.unreachable }}
        empty={null}
      >
        {(rows) => (
          <Card className="px-4">
            <ol>
              {rows.map((x) => {
                const siblings = siblingsOf(x);
                const at = siblings.indexOf(x);
                return (
                  <li
                    key={x.id}
                    className={`flex flex-wrap items-center gap-2 border-b border-border py-2 last:border-b-0 ${x.parentId ? 'pl-8' : ''}`}
                  >
                    <span className={`min-w-0 flex-1 ${x.parentId ? '' : 'font-semibold'}`}>
                      {x.name}
                    </span>
                    {x.isOffered ? null : <Badge tone="neutral">{k.notOffered}</Badge>}
                    {manage ? (
                      <span className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={k.up(x.name)}
                          disabled={at === 0 || action.busy}
                          onClick={() => move(x, 'up')}
                        >
                          <ArrowUp aria-hidden className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={k.down(x.name)}
                          disabled={at === siblings.length - 1 || action.busy}
                          onClick={() => move(x, 'down')}
                        >
                          <ArrowDown aria-hidden className="size-4" />
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setEditing(x)}>
                          <Pencil aria-hidden className="size-4" />
                          {k.edit}
                          <span className="sr-only"> {x.name}</span>
                        </Button>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </Card>
        )}
      </ListStates>
      {editing ? (
        <CourseSheet
          course={editing === 'new' ? undefined : editing}
          mains={list.filter((x) => x.parentId === null)}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {recheck.sheet}
    </div>
  );
}

function CourseSheet({
  course,
  mains,
  onClose,
}: {
  course: Course | undefined;
  mains: Course[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [offered, setOffered] = useState(course?.isOffered ?? true);
  const [confirming, setConfirming] = useState(false);
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey });
    onClose();
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      if (course) {
        // Only what changed: a rename never switches back a course someone else switched (A64).
        const change = changedOnly({ name: field(form, 'name'), isOffered: offered }, course);
        if (Object.keys(change).length > 0)
          await apiJson(`/api/catalogue/courses/${course.id}`, 'PATCH', change);
      } else
        await apiJson('/api/catalogue/courses', 'POST', {
          name: field(form, 'name'),
          parentId: field(form, 'parentId') || null,
        });
      await done();
    });
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={course ? course.name : k.add}
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField
          label={k.name}
          name="name"
          required
          defaultValue={course?.name}
          description={k.nameHint}
          error={action.issues.name}
        />
        {course ? (
          <div className="flex flex-col gap-1.5">
            <Switch label={k.offered} checked={offered} onCheckedChange={setOffered} />
            <p className="text-sm text-text-muted">{k.offeredHint}</p>
          </div>
        ) : (
          <SelectField
            label={k.below}
            name="parentId"
            options={[
              { value: '', label: k.main },
              ...mains.map((x) => ({ value: x.id, label: x.name })),
            ]}
            description={k.belowHint}
            error={action.issues.parentId}
          />
        )}
        <Problem>{action.error}</Problem>
        <Button type="submit" size="lg" wide loading={action.busy}>
          {c.save}
        </Button>
      </form>
      {course && course.key === null ? (
        <div className="mt-6 flex flex-col gap-2 border-t border-border pt-4">
          <p className="text-sm text-text-muted">{k.removeNote}</p>
          {confirming ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="danger"
                loading={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await apiJson(`/api/catalogue/courses/${course.id}/remove`, 'POST');
                    await done();
                  })
                }
              >
                {k.confirmRemove}
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                {k.cancel}
              </Button>
            </div>
          ) : (
            <Button variant="ghost" onClick={() => setConfirming(true)}>
              {k.remove}
            </Button>
          )}
        </div>
      ) : null}
      {recheck.sheet}
    </Sheet>
  );
}
