// A function's team in the browser (Phase 23b): the planner's cards (who is on it, what the menu
// needs and about what it costs, the updates), the page a chef or student reads, and the
// college's duties in Functions → Setup.
import {
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingList,
  PageHeader,
  SelectField,
  Switch,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { formatRupees, uuidv7 } from '@praxis/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { ApiError, apiJson } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { fr } from '../messages-function-records.ts';
import { fn } from '../messages-functions.ts';
import { MenuList, type MenuLine } from './function-menu.tsx';
import { t } from '../messages.ts';

export interface Member {
  userId: string;
  name: string;
  urn: string | null;
  batch: string | null;
  student: boolean;
  dutyId: string;
  duty: string;
  seen: boolean;
  outcome: string | null;
  hours: number | null;
}
export interface Needs {
  pax: number;
  lines: { name: string; need: string; ingredientId: string }[];
  notInCatalogue: string[];
  noRecipe: string[];
  notConverted: string[];
  costPaise: number | null;
  perHeadPaise: number | null;
  noRate: number;
}
export interface Update {
  kind: string;
  body: string;
  by: string | null;
  at: string;
}
export interface MemberDetail {
  as: 'member';
  id: string;
  number: string;
  status: string;
  changeWaiting: boolean;
  nature: string;
  heldOn: string | null;
  startTime: string | null;
  endTime: string | null;
  place: string | null;
  paxMin: number | null;
  paxMax: number | null;
  seating: string | null;
  service: string | null;
  menu: string[];
  menuLines: MenuLine[];
  inCharge: string;
  myDuty: string;
  seen: boolean;
  changedAt: string;
  arrangements: {
    special: string | null;
    entranceExit: string | null;
    visitorBook: string | null;
    flowers: string | null;
    others: string | null;
  } | null;
  team: { name: string; duty: string; student: boolean }[];
  updates: Update[];
  updatesCapped: boolean;
  needs: Needs | null;
}
interface Duty {
  id: string;
  name: string;
  isKitchen: boolean;
  status: string;
}
interface Found {
  id: string;
  name: string;
  urn: string | null;
  batch: string | null;
  student: boolean;
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
const m = fn.team;
const useDuties = () =>
  useQuery({
    queryKey: ['functions', 'duties'],
    queryFn: () => apiJson<Duty[]>('/api/functions/duties'),
  });
/** "URN 123 · BSc 2nd year", for a student; staff are told apart by the word. */
const about = (p: { urn: string | null; batch: string | null; student: boolean }) =>
  p.student ? [p.urn, p.batch].filter(Boolean).join(' · ') || m.student : m.staff;

/** Who is on the function, each with a duty. Every change is saved, and the person told, at once. */
export function TeamCard({
  id,
  team,
  readOnly,
  correcting = false,
}: {
  id: string;
  team: Member[];
  readOnly: boolean;
  /** A completed function: put on with what they did, or taken off; duties stay (audit A43). */
  correcting?: boolean;
}) {
  const queryClient = useQueryClient();
  const action = useAction();
  const duties = useDuties();
  const [q, setQ] = useState('');
  const [dutyId, setDutyId] = useState('');
  const [outcome, setOutcome] = useState('');
  const [removing, setRemoving] = useState<string>();
  const found = useQuery({
    queryKey: ['functions', 'people', q.trim()],
    queryFn: () => apiJson<Found[]>(`/api/functions/people?q=${encodeURIComponent(q.trim())}`),
    enabled: !readOnly && q.trim().length >= 2,
  });
  const active = (duties.data ?? []).filter((d) => d.status === 'active');
  // No duty is offered first: "In charge" heads the list and was given by mistake (dev check, 24 Dec 2026).
  const chosen = dutyId;
  // One person a request: two planners on one team never undo each other.
  const change = (userId: string, to: string | null) =>
    void action.run(async () => {
      await (to
        ? apiJson(`/api/functions/${id}/team/${userId}`, 'PUT', {
            dutyId: to,
            ...(correcting ? { outcome } : {}),
          })
        : apiJson(`/api/functions/${id}/team/${userId}`, 'DELETE'));
      await queryClient.invalidateQueries({ queryKey: ['functions'] });
    });
  return (
    <Card className="flex flex-col gap-4 p-5">
      <p className="text-sm text-text-muted">
        {readOnly ? m.leadOver : correcting ? m.leadCorrect : m.lead}
      </p>
      <Problem>{action.error}</Problem>
      {duties.error ? (
        <ErrorState
          title={navigator.onLine ? fn.list.unreachable : t.app.offlineAction}
          onRetry={() => void duties.refetch()}
          retryLabel={t.app.retry}
        />
      ) : null}
      {team.length === 0 ? (
        <p className="text-text-muted">{m.none}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {team.map((p) => (
            <li key={p.userId} className="flex flex-wrap items-center gap-3 py-3">
              <span className="flex min-w-40 flex-1 flex-col">
                <span className="font-medium">{p.name}</span>
                <span className="text-sm text-text-muted">{about(p)}</span>
              </span>
              <Badge tone={p.seen ? 'success' : 'neutral'}>{p.seen ? m.seen : m.notSeen}</Badge>
              {readOnly ? (
                <span>{p.duty}</span>
              ) : (
                <>
                  {correcting ? (
                    <span>{p.duty}</span>
                  ) : (
                    <SelectField
                      label={m.dutyOf(p.name)}
                      className="w-44"
                      value={p.dutyId}
                      onChange={(e) => change(p.userId, e.target.value)}
                      options={[
                        ...active.map((d) => ({ value: d.id, label: d.name })),
                        // A duty since archived stays with whoever holds it.
                        ...(active.some((d) => d.id === p.dutyId)
                          ? []
                          : [{ value: p.dutyId, label: p.duty }]),
                      ]}
                    />
                  )}
                  {/* Taking off tells the person at once: asked first, as other removals are (audit A69). */}
                  {removing === p.userId ? (
                    <>
                      <Button
                        variant="danger"
                        size="sm"
                        loading={action.busy}
                        onClick={() => {
                          setRemoving(undefined);
                          change(p.userId, null);
                        }}
                      >
                        {m.removeConfirm(p.name)}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setRemoving(undefined)}>
                        {m.keep}
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={action.busy}
                      onClick={() => setRemoving(p.userId)}
                    >
                      {m.remove}
                      <span className="sr-only"> {p.name}</span>
                    </Button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {readOnly ? null : (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <h3 className="font-display text-lg font-semibold">{m.addTitle}</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label={m.find}
              description={m.findHint}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <SelectField
              label={m.asDuty}
              value={chosen}
              onChange={(e) => setDutyId(e.target.value)}
              options={[
                { value: '', label: m.chooseDuty },
                ...active.map((d) => ({ value: d.id, label: d.name })),
              ]}
            />
            {correcting ? (
              <SelectField
                label={m.did}
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                options={[
                  { value: '', label: m.chooseDid },
                  { value: 'worked', label: fr.close.worked },
                  { value: 'absent', label: fr.close.absent },
                ]}
              />
            ) : null}
          </div>
          {q.trim().length < 2 ? null : found.error ? (
            <ErrorState
              title={navigator.onLine ? fn.list.unreachable : t.app.offlineAction}
              onRetry={() => void found.refetch()}
              retryLabel={t.app.retry}
            />
          ) : !found.data ? (
            <LoadingList rows={2} label={m.finding} />
          ) : found.data.filter((p) => !team.some((x) => x.userId === p.id)).length === 0 ? (
            <p className="text-text-muted">{m.noOne}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {found.data
                .filter((p) => !team.some((x) => x.userId === p.id))
                .map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <span className="flex flex-col">
                      <span className="font-medium">{p.name}</span>
                      <span className="text-sm text-text-muted">{about(p)}</span>
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={action.busy || !chosen || (correcting && !outcome)}
                      onClick={() => change(p.id, chosen)}
                    >
                      {m.add}
                      <span className="sr-only"> {p.name}</span>
                    </Button>
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

/** About what the menu needs for the guests; for those who plan, about what it costs too. */
export function NeedsCard({
  needs,
  pricePaise,
  issuedPaise = null,
}: {
  needs: Needs | null;
  pricePaise?: number | null;
  /** What the stores gave out for it, less what came back: for those who plan, with the stores on. */
  issuedPaise?: number | null;
}) {
  const n = fn.needs;
  if (!needs)
    return (
      <Card className="p-5">
        <p className="text-text-muted">{n.noPax}</p>
      </Card>
    );
  return (
    <Card className="flex flex-col gap-4 p-5">
      <p className="text-sm text-text-muted">{n.lead(needs.pax)}</p>
      {needs.costPaise === null ? null : (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <dt className="text-sm text-text-muted">{n.cost}</dt>
            <dd className="font-display text-xl font-semibold">
              {n.about(formatRupees(needs.costPaise))}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">{n.perHead}</dt>
            <dd className="font-display text-xl font-semibold">
              {needs.perHeadPaise === null ? '—' : n.about(formatRupees(needs.perHeadPaise))}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">{n.price}</dt>
            <dd className="font-display text-xl font-semibold">
              {pricePaise === null || pricePaise === undefined ? '—' : formatRupees(pricePaise)}
            </dd>
          </div>
        </dl>
      )}
      {issuedPaise === null ? null : (
        <p className="text-sm">
          {issuedPaise === 0
            ? n.nothingIssued
            : n.issued(
                formatRupees(issuedPaise),
                formatRupees(Math.round(issuedPaise / needs.pax)),
              )}
        </p>
      )}
      {needs.costPaise !== null && needs.noRate > 0 ? (
        <p className="text-sm text-text-muted">{n.noRate(needs.noRate)}</p>
      ) : null}
      {needs.lines.length === 0 ? (
        <p className="text-text-muted">{n.nothing}</p>
      ) : (
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-border text-sm text-text-muted">
              <th className="py-2 font-semibold">{n.ingredient}</th>
              <th className="py-2 text-right font-semibold">{n.need}</th>
            </tr>
          </thead>
          <tbody>
            {needs.lines.map((l) => (
              <tr key={l.ingredientId} className="border-b border-border last:border-b-0">
                <td className="py-2">{l.name}</td>
                <td className="py-2 text-right tabular-nums">{l.need}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {needs.notInCatalogue.length > 0 ? (
        <p className="text-sm">{n.notInCatalogue(needs.notInCatalogue.join(', '))}</p>
      ) : null}
      {needs.noRecipe.length > 0 ? (
        <p className="text-sm">{n.noRecipe(needs.noRecipe.join(', '))}</p>
      ) : null}
      {needs.notConverted.length > 0 ? (
        <p className="text-sm">{n.notConverted(needs.notConverted.join(', '))}</p>
      ) : null}
    </Card>
  );
}

function UpdateList({ updates, capped }: { updates: Update[]; capped: boolean }) {
  const u = fn.updates;
  return updates.length === 0 ? (
    <p className="text-text-muted">{u.none}</p>
  ) : (
    <ul>
      {updates.toReversed().map((e) => (
        <li key={e.at + e.body} className="border-b border-border py-2 last:border-b-0">
          <p className={e.kind === 'note' ? 'whitespace-pre-wrap' : 'font-medium'}>{e.body}</p>
          <p className="text-sm text-text-muted">
            {when(e.at)}
            {e.by ? ` · ${e.by}` : ''}
          </p>
        </li>
      ))}
      {capped ? <li className="pt-2 text-sm text-text-muted">{u.capped}</li> : null}
    </ul>
  );
}

/** What changed, newest first, and a note to the planners, the kitchen or the whole team. */
export function UpdatesCard({
  id,
  updates,
  capped,
  readOnly,
}: {
  id: string;
  updates: Update[];
  capped: boolean;
  readOnly: boolean;
}) {
  const u = fn.updates;
  const queryClient = useQueryClient();
  const action = useAction();
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState('planners');
  // One for each note: Add pressed again after a lost answer adds it once (A77).
  const [clientId, setClientId] = useState(() => uuidv7());
  return (
    <Card className="flex flex-col gap-4 p-5">
      {readOnly ? null : (
        <div className="flex flex-col gap-3">
          <Problem>{action.error}</Problem>
          <TextAreaField
            mono={false}
            label={u.note}
            description={u.noteHint}
            rows={2}
            maxLength={500}
            value={body}
            error={action.issues.body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex flex-wrap items-end gap-3">
            <SelectField
              label={u.audience}
              className="w-56"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              options={[
                { value: 'planners', label: u.planners },
                { value: 'kitchen', label: u.kitchen },
                { value: 'team', label: u.team },
              ]}
            />
            <Button
              loading={action.busy}
              disabled={body.trim().length === 0}
              onClick={() =>
                void action.run(async () => {
                  try {
                    await apiJson(`/api/functions/${id}/updates`, 'POST', {
                      body,
                      audience,
                      clientId,
                    });
                    setBody('');
                    setClientId(uuidv7());
                  } catch (error) {
                    // Saved before it was reworded: the list shows it, and this is a new note.
                    if (error instanceof ApiError && error.code === 'already_saved')
                      setClientId(uuidv7());
                    throw error;
                  } finally {
                    await queryClient.invalidateQueries({ queryKey: ['functions', id] });
                  }
                })
              }
            >
              {u.add}
            </Button>
          </div>
        </div>
      )}
      <UpdateList updates={updates} capped={capped} />
    </Card>
  );
}

/** What someone put on a function reads: when, where, their duty, the menu and who else is on it. */
export function MemberPage({ f }: { f: MemberDetail }) {
  const p = fn.member;
  const queryClient = useQueryClient();
  const action = useAction();
  const confirmed = f.status === 'permitted' || f.changeWaiting;
  const standing = confirmed
    ? p.confirmed
    : f.status === 'draft' || f.status === 'awaiting'
      ? p.provisional
      : f.status === 'completed'
        ? p.completed
        : f.status === 'cancelled'
          ? p.cancelled
          : p.notPermitted;
  const facts: [string, string][] = [
    [p.when, f.heldOn ? dateLabel(f.heldOn) : fn.list.noDate],
    [p.time, f.startTime ? `${f.startTime}${f.endTime ? `–${f.endTime}` : ''}` : '—'],
    [p.where, f.place ?? '—'],
    [p.guests, fn.list.guests(f.paxMin, f.paxMax) || '—'],
    [p.service, f.service ?? '—'],
    [p.seating, f.seating ?? '—'],
    [p.inCharge, f.inCharge],
  ];
  const arrangements: [string, string | null][] = f.arrangements
    ? [
        [fn.form.special, f.arrangements.special],
        [fn.form.entrance, f.arrangements.entranceExit],
        [fn.form.visitorBook, f.arrangements.visitorBook],
        [fn.form.flowers, f.arrangements.flowers],
        [fn.form.others, f.arrangements.others],
      ]
    : [];
  return (
    <>
      <PageHeader eyebrow={f.number} title={f.nature} />
      <div className="flex flex-col gap-4">
        <Card className="flex flex-col gap-3 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={confirmed ? 'success' : f.status === 'completed' ? 'accent' : 'warning'}>
              {standing.label}
            </Badge>
            <span className="font-semibold">{p.duty(f.myDuty)}</span>
          </div>
          <p>{standing.words}</p>
          <Problem>{action.error}</Problem>
          {f.seen || f.status === 'cancelled' || f.status === 'completed' ? (
            f.seen ? (
              <p className="text-sm text-text-muted">{p.seen}</p>
            ) : null
          ) : (
            <Button
              className="self-start"
              loading={action.busy}
              onClick={() =>
                void action.run(async () => {
                  // Refused as changed since: the page shows the new plan, to be read first.
                  try {
                    await apiJson(`/api/functions/${f.id}/seen`, 'POST', {
                      changedAt: f.changedAt,
                    });
                  } finally {
                    await queryClient.invalidateQueries({ queryKey: ['functions'] });
                  }
                })
              }
            >
              {p.markSeen}
            </Button>
          )}
        </Card>
        <Card className="p-5">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm text-text-muted">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card className="flex flex-col gap-2 p-5">
          <h2 className="font-display text-lg font-semibold">{fn.form.menu}</h2>
          {f.menu.length === 0 ? (
            <p className="text-text-muted">{p.noMenu}</p>
          ) : (
            <MenuList lines={f.menuLines} />
          )}
        </Card>
        {f.needs ? (
          <section className="flex flex-col gap-2">
            <h2 className="font-display text-lg font-semibold">{fn.tabs.needs}</h2>
            <NeedsCard needs={f.needs} />
          </section>
        ) : null}
        {arrangements.some(([, value]) => value) ? (
          <Card className="flex flex-col gap-2 p-5">
            <h2 className="font-display text-lg font-semibold">{fn.form.arrangements}</h2>
            <dl className="flex flex-col gap-2">
              {arrangements
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-sm text-text-muted">{label}</dt>
                    <dd className="whitespace-pre-wrap">{value}</dd>
                  </div>
                ))}
            </dl>
          </Card>
        ) : null}
        <Card className="flex flex-col gap-2 p-5">
          <h2 className="font-display text-lg font-semibold">{fn.tabs.team}</h2>
          <ul>
            {f.team.map((x) => (
              <li
                key={x.name + x.duty}
                className="flex flex-wrap justify-between gap-2 border-b border-border py-2 last:border-b-0"
              >
                <span>{x.name}</span>
                <span className="text-text-muted">{x.duty}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="flex flex-col gap-2 p-5">
          <h2 className="font-display text-lg font-semibold">{fn.tabs.updates}</h2>
          <UpdateList updates={f.updates} capped={f.updatesCapped} />
        </Card>
      </div>
    </>
  );
}

/** The college's duties, in Functions → Setup: added, marked as kitchen duties, archived. */
export function DutiesCard() {
  const d = fn.duties;
  const queryClient = useQueryClient();
  const action = useAction();
  const duties = useDuties();
  const [name, setName] = useState('');
  const change = (work: () => Promise<unknown>) =>
    void action.run(async () => {
      await work();
      await queryClient.invalidateQueries({ queryKey: ['functions', 'duties'] });
    });
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-display text-xl font-semibold">{d.title}</h2>
      <p className="text-sm text-text-muted">{d.lead}</p>
      <Problem>{action.error}</Problem>
      {duties.error ? (
        <ErrorState
          title={navigator.onLine ? fn.list.unreachable : t.app.offlineAction}
          onRetry={() => void duties.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !duties.data ? (
        <LoadingList rows={3} label={fn.list.loading} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {duties.data.map((duty) => (
            <li key={duty.id} className="flex flex-col gap-1 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium">
                  {duty.name}
                  {duty.status === 'archived' ? <Badge>{d.archived}</Badge> : null}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={action.busy}
                  onClick={() =>
                    change(() =>
                      apiJson(`/api/functions/duties/${duty.id}`, 'PATCH', {
                        archived: duty.status === 'active',
                      }),
                    )
                  }
                >
                  {duty.status === 'active' ? d.archive : d.restore}
                  <span className="sr-only"> {duty.name}</span>
                </Button>
              </div>
              {duty.status === 'active' ? (
                <Switch
                  label={d.kitchen(duty.name)}
                  checked={duty.isKitchen}
                  onCheckedChange={(isKitchen) =>
                    change(() =>
                      apiJson(`/api/functions/duties/${duty.id}`, 'PATCH', { isKitchen }),
                    )
                  }
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-3 border-t border-border pt-3">
        <TextField
          label={d.newName}
          className="min-w-48 flex-1"
          value={name}
          maxLength={60}
          error={action.issues.name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          variant="secondary"
          loading={action.busy}
          disabled={name.trim().length === 0}
          onClick={() =>
            change(async () => {
              await apiJson('/api/functions/duties', 'POST', { name });
              setName('');
            })
          }
        >
          {d.add}
        </Button>
      </div>
      <p className="text-sm text-text-muted">{d.kitchenHint}</p>
    </Card>
  );
}
