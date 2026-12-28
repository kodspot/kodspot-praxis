// A subject's syllabus dishes (J3), set by whoever runs the academic structure. Students pick from
// them when a session lets them choose another dish. Part of the academic screen's chunk.
import { Button, ErrorState, LoadingList, SelectField, Sheet } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson } from '../api.ts';
import { s } from '../messages-sessions.ts';
import { t } from '../messages.ts';

interface Dish {
  id: string;
  code: string;
  name: string;
  archived?: boolean;
}

export function SyllabusSheet({
  subject,
  onClose,
}: {
  subject: { id: string; code: string; name: string };
  onClose: () => void;
}) {
  const syllabus = useQuery({
    queryKey: ['syllabus', subject.id],
    queryFn: () => apiJson<{ dishes: Dish[] }>(`/api/academic/subjects/${subject.id}/syllabus`),
  });
  const dishes = useQuery({
    queryKey: ['catalogue', 'dishes', '', false],
    queryFn: () => apiJson<Dish[]>('/api/catalogue/dishes'),
  });
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={s.syllabus.title(`${subject.code} ${subject.name}`)}
      description={s.syllabus.lead}
    >
      {syllabus.data && dishes.data ? (
        <SyllabusForm subjectId={subject.id} chosen={syllabus.data.dishes} dishes={dishes.data} />
      ) : syllabus.error || dishes.error ? (
        <ErrorState
          title={navigator.onLine ? s.syllabus.unreachable : t.app.offlineAction}
          onRetry={() => void Promise.all([syllabus.refetch(), dishes.refetch()])}
          retryLabel={t.app.retry}
        />
      ) : (
        <LoadingList rows={3} label={s.syllabus.loading} />
      )}
    </Sheet>
  );
}

function SyllabusForm({
  subjectId,
  chosen,
  dishes,
}: {
  subjectId: string;
  chosen: Dish[];
  dishes: Dish[];
}) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [notice, setNotice] = useState<string>();
  const [rows, setRows] = useState(() => chosen.map((d, key) => ({ key, dishId: d.id })));
  const [nextKey, setNextKey] = useState(rows.length);
  // The list as this form read it (audit A64): a refetch while it is open does not move it.
  const [was, setWas] = useState(() => chosen.map((d) => d.id));
  // Archived dishes already on the list stay choosable for their own row.
  const options = [
    ...chosen
      .filter((d) => !dishes.some((x) => x.id === d.id))
      .map((d) => ({ value: d.id, label: `${d.name} (${s.form.archived})` })),
    ...dishes.map((d) => ({ value: d.id, label: `${d.name} · ${d.code}` })),
  ];
  const add = () => {
    const unused = dishes.find((d) => !rows.some((r) => r.dishId === d.id));
    if (!unused) return;
    setRows((all) => [...all, { key: nextKey, dishId: unused.id }]);
    setNextKey((k) => k + 1);
  };
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action.run(async () => {
      try {
        // The list as read: one changed meanwhile is refused, never undone unseen (audit A64).
        await apiJson(`/api/academic/subjects/${subjectId}/syllabus`, 'PUT', {
          dishIds: rows.map((r) => r.dishId),
          was,
        });
      } catch (failure) {
        if (failure instanceof ApiError && failure.code === 'stale') {
          await queryClient.invalidateQueries({ queryKey: ['syllabus', subjectId] });
          // Told, the next save is made over what is there now.
          const now = queryClient.getQueryData<{ dishes: Dish[] }>(['syllabus', subjectId]);
          if (now) setWas(now.dishes.map((d) => d.id));
        }
        throw failure;
      }
      setWas(rows.map((r) => r.dishId));
      await queryClient.invalidateQueries({ queryKey: ['syllabus', subjectId] });
      setNotice(s.form.saved);
    });
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Notice>{notice}</Notice>
      {rows.length === 0 ? <p className="text-text-muted">{s.syllabus.empty}</p> : null}
      <ol className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <li key={r.key} className="flex items-end gap-2">
            <SelectField
              className="min-w-0 flex-1"
              label={s.form.dish(i + 1)}
              value={r.dishId}
              onChange={(e) =>
                setRows((all) =>
                  all.map((x) => (x.key === r.key ? { ...x, dishId: e.target.value } : x)),
                )
              }
              options={options}
            />
            <Button
              variant="ghost"
              onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
            >
              {s.form.removeDish}
            </Button>
          </li>
        ))}
      </ol>
      {action.issues.dishIds ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {action.issues.dishIds}
        </p>
      ) : null}
      <Button variant="secondary" onClick={add} disabled={rows.length >= dishes.length}>
        <Plus aria-hidden className="size-4" />
        {s.form.addDish}
      </Button>
      <Problem>{action.error}</Problem>
      <Button type="submit" size="lg" wide loading={action.busy}>
        {s.form.save}
      </Button>
    </form>
  );
}
