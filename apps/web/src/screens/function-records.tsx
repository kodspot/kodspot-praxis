// Functions in the browser, Phase 23d and 23e: completing a function (each person said one by
// one), a person's record of functions, the register of a period and the report of who did what,
// each with its paper and its Excel file.
import { Badge, Button, Card, ErrorState, LoadingList, SelectField, TextField } from '@praxis/ui';
import { formatRupees } from '@praxis/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { ApiError, apiJson } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { bold, download, wide } from '../excel.ts';
import { fr } from '../messages-function-records.ts';
import { fn } from '../messages-functions.ts';
import { t } from '../messages.ts';
import { saveFile } from '../save-file.ts';
import type { Member } from './function-team.tsx';

/** Completing a function: no one has worked until someone says so. */
export function CloseCard({
  id,
  status,
  heldOn,
  team,
  actualPax,
}: {
  id: string;
  status: string;
  heldOn: string | null;
  team: Member[];
  actualPax: number | null;
}) {
  const c = fr.close;
  const queryClient = useQueryClient();
  const action = useAction();
  const [said, setSaid] = useState<Record<string, string>>(
    Object.fromEntries(team.flatMap((m) => (m.outcome ? [[m.userId, m.outcome]] : []))),
  );
  const [hours, setHours] = useState<Record<string, string>>(
    Object.fromEntries(
      team.flatMap((m) => (m.hours === null ? [] : [[m.userId, String(m.hours)]])),
    ),
  );
  const [guests, setGuests] = useState(actualPax === null ? '' : String(actualPax));
  const [bad, setBad] = useState<string>();
  const today = new Date().toLocaleDateString('en-CA');
  const open = status === 'permitted' || status === 'completed';
  if (!open || !heldOn || heldOn > today)
    return (
      <Card className="p-5">
        <p className="text-text-muted">{status === 'cancelled' ? c.over : c.notYet}</p>
      </Card>
    );
  const left = team.filter((m) => !said[m.userId]).length;
  const save = () => {
    const pax = guests.trim() === '' ? null : Number(guests);
    const typed = team.map((m) => ({
      userId: m.userId,
      outcome: said[m.userId],
      hours: (hours[m.userId] ?? '').trim() === '' ? undefined : Number(hours[m.userId]),
    }));
    if (
      (pax !== null && !Number.isInteger(pax)) ||
      typed.some((p) => p.hours !== undefined && Number.isNaN(p.hours))
    ) {
      setBad(c.badNumber);
      return;
    }
    setBad(undefined);
    void action.run(async () => {
      await apiJson(`/api/functions/${id}/close`, 'POST', {
        actualPax: pax,
        people: typed.map((p) =>
          p.outcome === 'worked' ? p : { userId: p.userId, outcome: p.outcome },
        ),
      });
      await queryClient.invalidateQueries({ queryKey: ['functions'] });
    });
  };
  return (
    <Card className="flex flex-col gap-4 p-5">
      <p className="text-sm text-text-muted">{status === 'completed' ? c.done : c.lead}</p>
      <Problem>{bad ?? action.error}</Problem>
      {team.length === 0 ? (
        <p className="text-text-muted">{c.noTeam}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {team.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-end gap-3 py-3">
              <span className="flex min-w-40 flex-1 flex-col">
                <span className="font-medium">{m.name}</span>
                <span className="text-sm text-text-muted">{m.duty}</span>
              </span>
              <SelectField
                label={c.outcomeOf(m.name)}
                className="w-48"
                value={said[m.userId] ?? ''}
                onChange={(e) => setSaid({ ...said, [m.userId]: e.target.value })}
                options={[
                  ...(said[m.userId] ? [] : [{ value: '', label: c.notSaid }]),
                  { value: 'worked', label: c.worked },
                  { value: 'absent', label: c.absent },
                ]}
              />
              {said[m.userId] === 'worked' ? (
                <TextField
                  label={c.hoursOf(m.name)}
                  className="w-32"
                  inputMode="decimal"
                  value={hours[m.userId] ?? ''}
                  onChange={(e) => setHours({ ...hours, [m.userId]: e.target.value })}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {left > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            onClick={() =>
              setSaid(Object.fromEntries(team.map((m) => [m.userId, said[m.userId] ?? 'worked'])))
            }
          >
            {c.rest}
          </Button>
          <span className="text-sm text-text-muted">{c.left(left)}</span>
        </div>
      ) : null}
      <TextField
        label={c.guests}
        className="max-w-48"
        inputMode="numeric"
        value={guests}
        onChange={(e) => setGuests(e.target.value)}
      />
      <Button className="self-start" loading={action.busy} disabled={left > 0} onClick={save}>
        {status === 'completed' ? c.correct : c.complete}
      </Button>
    </Card>
  );
}

interface Log {
  enabled: boolean;
  hours: number;
  entries: {
    number: string;
    nature: string;
    heldOn: string | null;
    duty: string;
    hours: number;
    guests: number | null;
    confirmedBy: string | null;
  }[];
}

/**
 * A person's record of functions: their own (no `userId`), or a student's or staff member's as
 * staff see it. Nothing shows while the college does not use Functions, or there is none yet and
 * `quiet` is set.
 */
export function FunctionLog({ userId, quiet = false }: { userId?: string; quiet?: boolean }) {
  const l = fr.log;
  const action = useAction();
  const log = useQuery({
    queryKey: ['functions', 'log', userId ?? 'me'],
    queryFn: () => apiJson<Log>(`/api/functions/log${userId ? `?userId=${userId}` : ''}`),
    retry: false,
  });
  // On a person's sheet it is an extra and stays quiet; on one's own records it says where it is.
  if (!log.data) {
    if (quiet) return null;
    return (
      <section className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-semibold">{l.title}</h2>
        {log.error ? (
          <ErrorState
            title={navigator.onLine ? fn.list.unreachable : t.app.offlineAction}
            onRetry={() => void log.refetch()}
            retryLabel={t.app.retry}
          />
        ) : (
          <LoadingList rows={1} label={l.loading} />
        )}
      </section>
    );
  }
  if (!log.data.enabled || (quiet && log.data.entries.length === 0)) return null;
  const { entries, hours } = log.data;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-display text-lg font-semibold">{l.title}</h2>
      <p className="text-sm text-text-muted">{l.lead}</p>
      <Problem>{action.error}</Problem>
      {entries.length === 0 ? (
        <p className="text-text-muted">{l.none}</p>
      ) : (
        <>
          <p className="font-medium">{l.total(entries.length, hours)}</p>
          <Card className="px-4">
            <ul>
              {entries.map((e) => (
                <li key={e.number} className="border-b border-border py-3 last:border-b-0">
                  <p className="font-medium">
                    {e.heldOn ? dateLabel(e.heldOn) : ''} · {e.nature}
                  </p>
                  <p>{l.row(e.duty, e.hours)}</p>
                  <p className="text-sm text-text-muted">
                    {[e.number, e.confirmedBy ? l.by(e.confirmedBy) : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
          <Button
            variant="secondary"
            className="self-start"
            loading={action.busy}
            onClick={() =>
              void action.run(() =>
                saveFile(
                  `/api/functions/log/paper${userId ? `?userId=${userId}` : ''}`,
                  l.file,
                  l.notSaved,
                ),
              )
            }
          >
            {l.print}
          </Button>
        </>
      )}
    </section>
  );
}

const day = (d: Date) => d.toLocaleDateString('en-CA');

/** What went wrong, in the server's words when it refused (a period too long), else as usual. */
const said = (error: unknown) =>
  error instanceof ApiError && error.status === 400
    ? error.message
    : navigator.onLine
      ? fn.list.unreachable
      : t.app.offlineAction;

/** A period, with the months people ask for one tap away. */
function usePeriod() {
  const now = new Date();
  const month = (back: number) => ({
    from: day(new Date(now.getFullYear(), now.getMonth() - back, 1)),
    to: day(new Date(now.getFullYear(), now.getMonth() - back + 1, 0)),
  });
  const [period, setPeriod] = useState(month(0));
  const picker = (
    <div className="flex flex-wrap items-end gap-3">
      <TextField
        label={fr.period.from}
        type="date"
        value={period.from}
        onChange={(e) => setPeriod({ ...period, from: e.target.value })}
      />
      <TextField
        label={fr.period.to}
        type="date"
        value={period.to}
        onChange={(e) => setPeriod({ ...period, to: e.target.value })}
      />
      <Button variant="ghost" onClick={() => setPeriod(month(0))}>
        {fr.period.thisMonth}
      </Button>
      <Button variant="ghost" onClick={() => setPeriod(month(1))}>
        {fr.period.lastMonth}
      </Button>
      <Button variant="ghost" onClick={() => setPeriod({ from: day(now), to: day(now) })}>
        {fr.period.today}
      </Button>
    </div>
  );
  const valid = period.from !== '' && period.to !== '' && period.from <= period.to;
  return {
    period,
    valid,
    query: `from=${period.from}&to=${period.to}`,
    picker: (
      <>
        {picker}
        {valid ? null : (
          <p role="alert" className="text-sm font-medium text-danger">
            {fr.period.invalid}
          </p>
        )}
      </>
    ),
  };
}

interface RegisterRow {
  id: string;
  number: string;
  heldOn: string | null;
  startTime: string | null;
  endTime: string | null;
  nature: string;
  partyName: string | null;
  place: string | null;
  paxMax: number | null;
  actualPax: number | null;
  pricePaise: number | null;
  inCharge: string;
  status: string;
  version: number | null;
  signedVersion: number | null;
  people: number;
  worked: number;
}

const time = (x: RegisterRow) =>
  x.startTime ? `${x.startTime}${x.endTime ? `–${x.endTime}` : ''}` : '';

/** The register: every function of a period, with its paper, its Excel file and its prospectuses. */
export function RegisterPanel() {
  const r = fr.register;
  const navigate = useNavigate();
  const action = useAction();
  const { period, picker, valid, query } = usePeriod();
  const register = useQuery({
    queryKey: ['functions', 'register', query],
    queryFn: () => apiJson<{ rows: RegisterRow[] }>(`/api/functions/register?${query}`),
    enabled: valid,
  });
  const rows = register.data?.rows ?? [];
  const guests = (x: RegisterRow) =>
    x.actualPax !== null ? String(x.actualPax) : x.paxMax !== null ? r.about(x.paxMax) : '';
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">{r.lead}</p>
      {picker}
      <Problem>{action.error}</Problem>
      {!valid ? null : register.error ? (
        <ErrorState
          title={said(register.error)}
          onRetry={() => void register.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !register.data ? (
        <LoadingList rows={3} label={r.loading} />
      ) : rows.length === 0 ? (
        <p className="text-text-muted">{r.none}</p>
      ) : (
        <>
          <p className="font-medium">
            {r.count(rows.length, rows.filter((x) => x.status === 'completed').length)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              loading={action.busy}
              onClick={() =>
                void action.run(() =>
                  saveFile(
                    `/api/functions/register/paper?${query}`,
                    `${r.file(period.from, period.to)}.pdf`,
                    r.notSaved,
                  ),
                )
              }
            >
              {r.paper}
            </Button>
            <Button
              variant="secondary"
              disabled={action.busy}
              onClick={() =>
                void action.run(() =>
                  saveFile(
                    `/api/functions/prospectuses?${query}`,
                    r.prospectusFile(period.from, period.to),
                    r.notSaved,
                  ),
                )
              }
            >
              {r.prospectuses}
            </Button>
            <Button
              variant="secondary"
              disabled={action.busy}
              onClick={() =>
                void action.run(() =>
                  download(
                    [
                      {
                        sheet: r.tab,
                        columns: wide([18, 12, 12, 18, 24, 22, 10, 14, 20, 22, 9, 12, 8, 8]),
                        data: [
                          r.columns.map(bold),
                          ...rows.map((x) => [
                            { value: x.number },
                            { value: x.heldOn ?? '' },
                            { value: time(x) },
                            { value: x.nature },
                            { value: x.partyName ?? '' },
                            { value: x.place ?? '' },
                            { value: guests(x) },
                            { value: x.pricePaise === null ? '' : String(x.pricePaise / 100) },
                            { value: x.inCharge },
                            { value: fr.status(x.status) },
                            { value: x.version === null ? '' : String(x.version) },
                            { value: x.signedVersion === null ? '' : String(x.signedVersion) },
                            { value: String(x.people) },
                            { value: String(x.worked) },
                          ]),
                        ],
                      },
                    ],
                    `${r.file(period.from, period.to)}.xlsx`,
                  ),
                )
              }
            >
              {r.excel}
            </Button>
          </div>
          <Card className="px-4">
            <ul>
              {rows.map((x) => (
                <li key={x.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    className="flex w-full flex-col gap-1 py-3 text-left"
                    onClick={() => void navigate({ to: `/functions/${x.id}` })}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        {x.heldOn ? dateLabel(x.heldOn) : ''} {time(x)}
                      </span>
                      <Badge tone={x.status === 'completed' ? 'success' : 'neutral'}>
                        {fr.status(x.status)}
                      </Badge>
                    </span>
                    <span className="font-medium">
                      {[x.nature, x.partyName].filter(Boolean).join(' · ')}
                    </span>
                    <span className="text-sm text-text-muted">
                      {[
                        x.number,
                        x.place,
                        guests(x),
                        x.pricePaise === null ? '' : formatRupees(x.pricePaise),
                        x.inCharge,
                        r.version(x.version, x.signedVersion),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}

interface Contribution {
  userId: string;
  name: string;
  urn: string | null;
  batch: string | null;
  student: boolean;
  worked: number;
  hours: number;
  absent: number;
  duties: { duty: string; count: number }[];
  inChargeOf: number;
}

const duties = (p: Contribution) => p.duties.map((d) => `${d.duty} ${d.count}`).join(', ');

/** Who did what over a period: staff, then students. */
export function ReportsPanel() {
  const r = fr.reports;
  const action = useAction();
  const { period, picker, valid, query } = usePeriod();
  const report = useQuery({
    queryKey: ['functions', 'contributions', query],
    queryFn: () => apiJson<{ people: Contribution[] }>(`/api/functions/contributions?${query}`),
    enabled: valid,
  });
  const people = report.data?.people ?? [];
  const group = (title: string, list: Contribution[]) =>
    list.length === 0 ? null : (
      <section className="flex flex-col gap-2">
        <h3 className="font-display text-lg font-semibold">{title}</h3>
        <Card className="px-4">
          <ul>
            {list.map((p) => (
              <li key={p.userId} className="border-b border-border py-3 last:border-b-0">
                <p className="font-medium">
                  {p.name}
                  {p.student ? (
                    <span className="font-normal text-text-muted">
                      {' '}
                      · {[p.urn, p.batch].filter(Boolean).join(' · ')}
                    </span>
                  ) : null}
                </p>
                <p>{r.line(p.worked, p.hours)}</p>
                <p className="text-sm text-text-muted">
                  {[
                    duties(p),
                    p.absent ? r.absent(p.absent) : '',
                    p.inChargeOf ? r.inCharge(p.inChargeOf) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      </section>
    );
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">{r.lead}</p>
      {picker}
      <Problem>{action.error}</Problem>
      {!valid ? null : report.error ? (
        <ErrorState
          title={said(report.error)}
          onRetry={() => void report.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !report.data ? (
        <LoadingList rows={3} label={r.loading} />
      ) : people.length === 0 ? (
        <p className="text-text-muted">{r.none}</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              loading={action.busy}
              onClick={() =>
                void action.run(() =>
                  saveFile(
                    `/api/functions/contributions/paper?${query}`,
                    `${r.file(period.from, period.to)}.pdf`,
                    fr.register.notSaved,
                  ),
                )
              }
            >
              {r.paper}
            </Button>
            <Button
              variant="secondary"
              disabled={action.busy}
              onClick={() =>
                void action.run(() =>
                  download(
                    [
                      {
                        sheet: r.tab,
                        columns: wide([26, 16, 20, 16, 8, 36, 12, 12]),
                        data: [
                          r.columns.map(bold),
                          ...people.map((p) => [
                            { value: p.name },
                            { value: p.urn ?? '' },
                            { value: p.student ? (p.batch ?? '') : r.staff },
                            { value: String(p.worked) },
                            { value: String(p.hours) },
                            { value: duties(p) },
                            { value: String(p.absent) },
                            { value: String(p.inChargeOf) },
                          ]),
                        ],
                      },
                    ],
                    `${r.file(period.from, period.to)}.xlsx`,
                  ),
                )
              }
            >
              {r.excel}
            </Button>
          </div>
          {group(
            r.staff,
            people.filter((p) => !p.student),
          )}
          {group(
            r.students,
            people.filter((p) => p.student),
          )}
        </>
      )}
    </div>
  );
}

interface Coming {
  on: string;
  startTime: string | null;
  place: string | null;
  nature: string;
  pax: number | null;
  menu: string[];
  needs: { name: string; need: string }[];
  notEstimated: string[];
}

/** For the stores: the permitted functions to come and about what they need. Quiet when none. */
export function ComingFunctions() {
  const s = fr.stores;
  const coming = useQuery({
    queryKey: ['stores', 'functions'],
    queryFn: () => apiJson<Coming[]>('/api/stores/functions'),
    retry: false,
  });
  if (!coming.data || coming.data.length === 0) return null;
  return (
    <details className="rounded-md border border-border bg-surface-raised p-4">
      <summary className="cursor-pointer font-semibold">
        {s.title} ({coming.data.length})
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-sm text-text-muted">{s.lead}</p>
        <ul className="flex flex-col gap-3">
          {coming.data.map((f) => (
            <li key={f.on + f.nature + (f.startTime ?? '')} className="flex flex-col gap-1">
              <p className="font-medium">
                {dateLabel(f.on)}
                {f.startTime ? ` · ${f.startTime}` : ''} · {f.nature}
              </p>
              <p className="text-sm text-text-muted">
                {[f.place, s.guests(f.pax), f.menu.join(', ')].filter(Boolean).join(' · ')}
              </p>
              {f.needs.length > 0 ? (
                <p className="text-sm">{f.needs.map((n) => `${n.name} ${n.need}`).join(', ')}</p>
              ) : null}
              {f.notEstimated.length > 0 ? (
                <p className="text-sm text-text-muted">
                  {s.notEstimated(f.notEstimated.join(', '))}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
