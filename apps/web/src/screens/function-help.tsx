// What makes the next function quicker to write (Phase 25; Kishan, 28 Dec 2026): the usual words to
// choose from, the customer who comes again, the arrangements added as they are needed, and a new
// function from an earlier one. All of it reads the functions already kept; none is a list to set up.
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingList,
  Sheet,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { apiJson } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { fn } from '../messages-functions.ts';
import { t } from '../messages.ts';

const ARRANGEMENTS = [
  { key: 'specialArrangements', label: fn.form.special, most: 1000 },
  { key: 'flowers', label: fn.form.flowers, most: 500 },
  { key: 'entranceExit', label: fn.form.entrance, most: 500 },
  { key: 'visitorBook', label: fn.form.visitorBook, most: 500 },
  { key: 'otherArrangements', label: fn.form.others, most: 1000 },
  { key: 'note', label: fn.form.note, most: 2000 },
] as const;
type Arrangement = (typeof ARRANGEMENTS)[number]['key'];
type Line = 'nature' | 'paymentMode' | 'venue' | 'seating' | 'service';
/** What the college wrote before, by field (GET /api/functions/suggestions). */
export type Past = Record<Line | Exclude<Arrangement, 'note'>, string[]>;

/** Offered from the first function on, until the college has words of its own. */
export const STARTERS: Record<Line, string[]> = {
  nature: [
    'Lunch',
    'Dinner',
    'High tea',
    'Meeting',
    'Conference',
    'Birthday party',
    'Wedding reception',
    'Farewell',
  ],
  paymentMode: ['Cash', 'UPI', 'Card', 'Cheque', 'Bank transfer', 'College account'],
  venue: [],
  seating: [
    'Round tables',
    'Long tables',
    'Theatre style',
    'Classroom style',
    'U-shape',
    'Standing',
  ],
  service: ['Buffet', 'Table service', 'Family service', 'Banana leaf service', 'Packed meals'],
};
export const merged = (own: string[] | undefined, starters: string[]) => {
  const words = own ?? [];
  const has = new Set(words.map((w) => w.toLowerCase()));
  return [...words, ...starters.filter((s) => !has.has(s.toLowerCase()))].map((value) => ({
    value,
  }));
};

export interface Customer {
  partyName: string;
  billTo: string | null;
  bookedBy: string | null;
  partyMobile: string | null;
  paymentMode: string | null;
  nature: string;
  heldOn: string | null;
}
/** Earlier customers whose name has these letters, looked for once the typing rests. */
export function useCustomers(typed: string): Customer[] {
  const wanted = typed.trim();
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(wanted), 250);
    return () => clearTimeout(timer);
  }, [wanted]);
  const found = useQuery({
    queryKey: ['functions', 'customers', asked],
    queryFn: () => apiJson<Customer[]>('/api/functions/customers', 'POST', { q: asked }),
    enabled: asked.length >= 2 && wanted !== '',
    placeholderData: (before) => before,
  });
  return wanted.length >= 2 ? (found.data ?? []) : [];
}

/** The arrangements in use, and a button for each of the others. */
export function ArrangementFields({
  values,
  issues,
  past,
  readOnly,
  onChange,
}: {
  values: Record<Arrangement, string>;
  issues: Record<string, string>;
  past: Past | undefined;
  readOnly: boolean;
  onChange: (key: Arrangement, value: string) => void;
}) {
  const f = fn.form;
  const [opened, setOpened] = useState<Arrangement[]>([]);
  const open = (key: Arrangement) => values[key] !== '' || opened.includes(key) || !!issues[key];
  const rest = ARRANGEMENTS.filter((a) => !open(a.key));
  if (readOnly && rest.length === ARRANGEMENTS.length)
    return <p className="text-text-muted">{f.arrangementsNone}</p>;
  return (
    <>
      {ARRANGEMENTS.filter((a) => open(a.key)).map((a) => {
        const before = a.key === 'note' ? [] : (past?.[a.key] ?? []);
        return (
          <div key={a.key} className="flex min-w-0 flex-col gap-1.5">
            <TextAreaField
              label={a.label}
              description={a.key === 'note' ? f.noteHint : undefined}
              mono={false}
              rows={2}
              maxLength={a.most}
              disabled={readOnly}
              // Opened by its button just now: the cursor goes where the person is looking.
              autoFocus={opened.includes(a.key) && values[a.key] === ''}
              value={values[a.key]}
              error={issues[a.key]}
              onChange={(e) => {
                // Emptied while being written: it stays.
                if (!opened.includes(a.key)) setOpened([...opened, a.key]);
                onChange(a.key, e.target.value);
              }}
            />
            {!readOnly && values[a.key] === '' && before.length > 0 ? (
              <div className="flex flex-col items-start gap-1 text-sm">
                <span className="text-text-muted">{f.use}</span>
                {before.map((text) => (
                  <button
                    key={text}
                    type="button"
                    className="line-clamp-2 min-h-9 rounded-md border border-border px-3 py-1.5 text-left hover:bg-surface-sunken"
                    onClick={() => onChange(a.key, text)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
      {readOnly || rest.length === 0 ? null : (
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          {rest.map((a) => (
            <Button
              key={a.key}
              size="sm"
              variant="secondary"
              className="min-h-11"
              onClick={() => setOpened([...opened, a.key])}
            >
              <Plus aria-hidden className="size-4" />
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

interface Earlier {
  id: string;
  number: string;
  nature: string;
  partyName: string | null;
  heldOn: string | null;
}
const titleOf = (f: Earlier) => [f.nature, f.partyName].filter(Boolean).join(' · ');

/** A new draft from an earlier function (`from`, or one chosen here), for its customer or another. */
export function CopySheet({
  from,
  unsaved,
  onClose,
}: {
  from?: Earlier;
  unsaved: boolean;
  onClose: () => void;
}) {
  const d = fn.detail;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const action = useAction();
  const [chosen, setChosen] = useState(from);
  const [search, setSearch] = useState('');
  const lists = useQuery({
    queryKey: ['functions', 'list', 'both'],
    queryFn: async () => {
      const [coming, past] = await Promise.all(
        ['coming', 'past'].map((when) =>
          apiJson<{ functions: Earlier[] }>(`/api/functions?when=${when}`),
        ),
      );
      return [...(past?.functions ?? []), ...(coming?.functions ?? [])];
    },
    enabled: !from,
  });
  const needle = search.trim().toLowerCase();
  const found = (lists.data ?? []).filter((f) =>
    `${titleOf(f)} ${f.number}`.toLowerCase().includes(needle),
  );
  const copy = (keepCustomer: boolean) =>
    void action.run(async () => {
      if (!chosen) return;
      const { id } = await apiJson<{ id: string }>(`/api/functions/${chosen.id}/copy`, 'POST', {
        keepCustomer,
      });
      onClose();
      void queryClient.invalidateQueries({ queryKey: ['functions'] });
      // What is not saved was said above, before there was a new draft to go to.
      void navigate({ to: `/functions/${id}`, ignoreBlocker: true });
    });
  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={from ? d.copy : d.copyStart}
      description={d.copyLead}
    >
      {chosen ? (
        <div className="flex flex-col gap-4">
          <p className="font-semibold">
            {titleOf(chosen)}
            {chosen.heldOn ? `, ${dateLabel(chosen.heldOn)}` : ''}
          </p>
          {unsaved ? (
            <p className="rounded-md bg-warning-soft px-3 py-2 text-sm font-medium">
              {d.copyUnsaved}
            </p>
          ) : null}
          <Problem>{action.error}</Problem>
          <div className="flex flex-col gap-1">
            <Button wide loading={action.busy} onClick={() => copy(false)}>
              {d.copyOther}
            </Button>
            <p className="text-sm text-text-muted">{d.copyOtherHint}</p>
          </div>
          <div className="flex flex-col gap-1">
            <Button wide variant="secondary" loading={action.busy} onClick={() => copy(true)}>
              {d.copySame}
            </Button>
            <p className="text-sm text-text-muted">{d.copySameHint}</p>
          </div>
          <p className="text-sm font-medium">{d.copyRead}</p>
          {from ? null : (
            <Button variant="ghost" onClick={() => setChosen(undefined)}>
              {d.copyBack}
            </Button>
          )}
        </div>
      ) : lists.error ? (
        <ErrorState
          title={navigator.onLine ? fn.list.unreachable : t.app.offlineAction}
          onRetry={() => void lists.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !lists.data ? (
        <LoadingList rows={4} label={fn.list.loading} />
      ) : (
        <div className="flex flex-col gap-3">
          <TextField
            label={d.copyFind}
            type="search"
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {found.length === 0 ? <EmptyState title={d.copyNone} /> : null}
          <ul className="flex flex-col">
            {found.slice(0, 50).map((f) => (
              <li key={f.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  className="flex min-h-12 w-full flex-col py-2 text-left hover:bg-surface-sunken"
                  onClick={() => setChosen(f)}
                >
                  <span className="font-semibold">{titleOf(f)}</span>
                  <span className="text-sm text-text-muted">
                    {[f.heldOn ? dateLabel(f.heldOn) : fn.list.noDate, f.number].join(' · ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
