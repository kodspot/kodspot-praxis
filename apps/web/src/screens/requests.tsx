// Students' requests for ingredients the catalogue lacks (J4.4), for whoever may edit the
// catalogue: add it, point it at an item already there, or turn it down. Part of the catalogue chunk.
import {
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  SelectField,
  Sheet,
  Button,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson, field } from '../api.ts';
import { ListStates } from '../list-states.tsx';
import { c } from '../messages-catalogue.ts';
import { r } from '../messages-records.ts';
import { t } from '../messages.ts';

interface Request {
  id: string;
  name: string;
  lines: number;
  createdAt: string;
}
interface Unit {
  id: string;
  code: string;
  name: string;
}
interface Ingredient {
  id: string;
  name: string;
}

export function Requests() {
  const [open, setOpen] = useState<Request>();
  const query = useQuery({
    queryKey: ['ingredient-requests'],
    queryFn: () => apiJson<{ requests: Request[]; more: boolean }>('/api/ingredient-requests'),
  });
  return (
    <>
      <ListStates
        labels={{ ...r.requests, noPermission: c.noPermission }}
        query={{
          isPending: query.isPending,
          error: query.error,
          data: query.data?.requests,
          refetch: query.refetch,
        }}
        empty={<EmptyState title={r.requests.emptyTitle}>{r.requests.empty}</EmptyState>}
      >
        {(rows) => (
          <Card className="px-4">
            <ul>
              {rows.map((q) => (
                <li key={q.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setOpen(q)}
                    className="flex min-h-14 w-full items-center justify-between gap-3 py-2.5 text-left"
                  >
                    <span className="font-semibold">{q.name}</span>
                    <span className="text-sm text-text-muted">{r.requests.used(q.lines)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </ListStates>
      {query.data?.more ? <p className="mt-3 text-sm text-text-muted">{r.requests.more}</p> : null}
      {open ? <Resolve request={open} onClose={() => setOpen(undefined)} /> : null}
    </>
  );
}

function Resolve({ request, onClose }: { request: Request; onClose: () => void }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [choice, setChoice] = useState<'add' | 'merge' | 'reject'>('add');
  const units = useQuery({
    queryKey: ['catalogue', 'units'],
    queryFn: () => apiJson<Unit[]>('/api/catalogue/units'),
    staleTime: 600_000,
  });
  const ingredients = useQuery({
    queryKey: ['catalogue', 'ingredients', '', false],
    queryFn: () => apiJson<Ingredient[]>('/api/catalogue/ingredients'),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = field(form, 'name').trim();
    const body =
      choice === 'add'
        ? {
            action: 'add',
            ingredient: {
              name,
              // The student's word stays findable when the item is named otherwise.
              aliases: name.toLowerCase() === request.name.toLowerCase() ? [] : [request.name],
              defaultUnitId: field(form, 'unit'),
              category: field(form, 'category').trim() || null,
              kind: field(form, 'kind') || 'ingredient',
            },
          }
        : choice === 'merge'
          ? { action: 'merge', ingredientId: field(form, 'ingredient') }
          : { action: 'reject', note: field(form, 'note').trim() || undefined };
    void action.run(async () => {
      await apiJson(`/api/ingredient-requests/${request.id}/resolve`, 'POST', body);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ingredient-requests'] }),
        queryClient.invalidateQueries({ queryKey: ['catalogue'] }),
      ]);
      onClose();
    });
  }
  const issues = action.issues;
  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={request.name}
      description={r.requests.used(request.lines)}
    >
      {units.data && ingredients.data ? (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <SelectField
            label={r.requests.choice}
            value={choice}
            onChange={(e) =>
              setChoice(
                e.target.value === 'merge'
                  ? 'merge'
                  : e.target.value === 'reject'
                    ? 'reject'
                    : 'add',
              )
            }
            options={[
              { value: 'add', label: r.requests.add },
              { value: 'merge', label: r.requests.merge },
              { value: 'reject', label: r.requests.reject },
            ]}
          />
          {choice === 'add' ? (
            <>
              <TextField
                label={c.ingredient.name}
                name="name"
                defaultValue={request.name}
                required
                error={issues['ingredient.name']}
              />
              <SelectField
                label={c.ingredient.unit}
                name="unit"
                defaultValue={units.data[0]?.id}
                options={units.data.map((u) => ({ value: u.id, label: `${u.name} (${u.code})` }))}
                error={issues['ingredient.defaultUnitId']}
              />
              <TextField label={c.ingredient.category} name="category" />
              <SelectField
                label={c.kinds.label}
                name="kind"
                defaultValue="ingredient"
                options={[
                  { value: 'ingredient', label: c.kinds.ingredient },
                  { value: 'material', label: c.kinds.material },
                ]}
              />
            </>
          ) : choice === 'merge' ? (
            <SelectField
              label={r.requests.mergeWith}
              name="ingredient"
              defaultValue=""
              required
              options={[
                { value: '', label: r.requests.pick },
                ...ingredients.data.map((i) => ({ value: i.id, label: i.name })),
              ]}
              error={issues.ingredientId}
            />
          ) : (
            <TextField label={r.requests.note} name="note" maxLength={500} />
          )}
          <Problem>{action.error}</Problem>
          <Button type="submit" size="lg" wide loading={action.busy}>
            {choice === 'add'
              ? r.requests.add
              : choice === 'merge'
                ? r.requests.merge
                : r.requests.reject}
          </Button>
        </form>
      ) : units.error || ingredients.error ? (
        <ErrorState
          title={navigator.onLine ? c.unreachable : t.app.offlineAction}
          onRetry={() => void Promise.all([units.refetch(), ingredients.refetch()])}
          retryLabel={t.app.retry}
        />
      ) : (
        <LoadingList rows={3} label={r.requests.loading} />
      )}
    </Sheet>
  );
}
