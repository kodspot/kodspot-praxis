// Functions (Phase 23a; Kishan, 24 Dec 2026): the lunches, meetings and parties the college
// caters. The list by day, one function's page (its standing with the principal, the form of the
// paper prospectus, its history), a new function, and the module's own setup.
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  PickerField,
  SelectField,
  Sheet,
  SuggestField,
  Switch,
  Tabs,
  TextAreaField,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker, useNavigate } from '@tanstack/react-router';
import { formatRupees, rupeesToPaise } from '@praxis/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { BackLink } from '../back-link.tsx';
import { dateLabel } from '../dates.ts';
import { ListStates } from '../list-states.tsx';
import { fn } from '../messages-functions.ts';
import {
  DutiesCard,
  MemberPage,
  NeedsCard,
  TeamCard,
  UpdatesCard,
  type Member,
  type MemberDetail,
  type Needs,
  type Update,
} from './function-team.tsx';
import {
  ArrangementFields,
  CopySheet,
  merged,
  STARTERS,
  useCustomers,
  type Customer,
  type Past,
} from './function-help.tsx';
import { MenuEditor, type MenuLine } from './function-menu.tsx';
import { PapersCard } from './function-papers.tsx';
import { CloseCard, RegisterPanel, ReportsPanel } from './function-records.tsx';
import { fr } from '../messages-function-records.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';

interface Summary {
  id: string;
  number: string;
  status: string;
  nature: string;
  partyName: string | null;
  heldOn: string | null;
  startTime: string | null;
  endTime: string | null;
  place: string | null;
  paxMin: number | null;
  paxMax: number | null;
  inCharge: string;
  changeWaiting: boolean;
  myDuty: string | null;
}
interface Detail extends Summary {
  as: 'planner';
  inCatalogue: boolean[];
  menuLines: MenuLine[];
  issuedPaise: number | null;
  team: Member[];
  mySeen: boolean | null;
  changedAt: string;
  updates: Update[];
  updatesCapped: boolean;
  needs: Needs | null;
  actualPax: number | null;
  billTo: string | null;
  bookedBy: string | null;
  partyMobile: string | null;
  idCopyCollected: boolean;
  paymentMode: string | null;
  pricePaise: number | null;
  bookedOn: string | null;
  labId: string | null;
  venue: string | null;
  seating: string | null;
  service: string | null;
  vips: string | null;
  specialArrangements: string | null;
  entranceExit: string | null;
  visitorBook: string | null;
  flowers: string | null;
  otherArrangements: string | null;
  note: string | null;
  menu: string[];
  inChargeId: string;
  permitted: object | null;
  permittedBy: string | null;
  permittedAt: string | null;
  changed: string[];
  missing: string[];
  updatedAt: string;
  history: {
    from: string | null;
    to: string;
    by: string | null;
    reason: string | null;
    at: string;
  }[];
  may: {
    edit: boolean;
    send: boolean;
    decide: boolean;
    withdraw: boolean;
    cancel: boolean;
    correct: boolean;
  };
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
const TONE: Record<string, 'neutral' | 'accent' | 'success' | 'warning' | 'danger'> = {
  draft: 'neutral',
  awaiting: 'warning',
  permitted: 'success',
  refused: 'danger',
  withdrawn: 'danger',
  completed: 'accent',
  cancelled: 'neutral',
};
function Standing({ status, changeWaiting }: { status: string; changeWaiting: boolean }) {
  return changeWaiting ? (
    <Badge tone="warning">{fn.changeWaiting}</Badge>
  ) : (
    <Badge tone={TONE[status] ?? 'neutral'}>{fn.status(status)}</Badge>
  );
}

export default function FunctionsScreen({
  data,
  me,
  id,
}: {
  data: Bootstrap;
  me: Me;
  /** A function's id, or `new` or `setup`. */
  id: string | undefined;
}) {
  return (
    <Shell data={data} me={me} active="functions">
      {id === 'setup' ? (
        <Setup />
      ) : id === 'new' ? (
        <NewFunction me={me} />
      ) : id ? (
        <One key={id} id={id} me={me} />
      ) : (
        <All me={me} />
      )}
    </Shell>
  );
}

/** A new function: the empty form, or one started from a function planned before. */
function NewFunction({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [initial] = useState(() => ({ ...BLANK, bookedOn: today() }));
  return (
    <>
      <BackLink to="/functions" label={fn.form.back} />
      <PageHeader
        title={fn.form.newTitle}
        action={
          <Button variant="secondary" onClick={() => setOpen(true)}>
            {fn.detail.copyStart}
          </Button>
        }
      />
      <Editor initial={initial} catalogueEdit={can(me, 'catalogue.edit')} onUnsaved={setUnsaved} />
      {open ? <CopySheet unsaved={unsaved} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function All({ me }: { me: Me }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState('coming');
  // The register and the reports have their own period; the list behind them stays the coming one.
  const which = tab === 'past' ? 'past' : 'coming';
  const list = useQuery({
    queryKey: ['functions', 'list', which],
    queryFn: () =>
      apiJson<{ enabled: boolean; mayPlan: boolean; functions: Summary[]; capped: boolean }>(
        `/api/functions?when=${which}`,
      ),
  });
  const mayPlan = can(me, 'functions.manage');
  const off = list.data && !list.data.enabled;
  const rows = (
    <ListStates
      labels={fn.list}
      query={{
        isPending: list.isPending,
        error: list.error,
        data: list.data?.functions,
        refetch: list.refetch,
      }}
      empty={
        <EmptyState title={fn.list.emptyTitle}>
          {mayPlan ? fn.list.empty : fn.list.emptyTeam}
        </EmptyState>
      }
    >
      {(found) => (
        <Card className="px-4">
          <ul>
            {found.map((f) => (
              <li key={f.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  className="flex w-full flex-col gap-1 py-3 text-left"
                  onClick={() => void navigate({ to: `/functions/${f.id}` })}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">
                      {f.heldOn ? dateLabel(f.heldOn) : fn.list.noDate}
                      {f.startTime ? ` · ${f.startTime}${f.endTime ? `–${f.endTime}` : ''}` : ''}
                    </span>
                    <Standing status={f.status} changeWaiting={f.changeWaiting} />
                  </span>
                  <span className="font-medium">
                    {[f.nature, f.partyName].filter(Boolean).join(' · ')}
                  </span>
                  <span className="text-sm text-text-muted">
                    {[
                      f.place,
                      fn.list.guests(f.paxMin, f.paxMax),
                      f.myDuty ? fn.list.myDuty(f.myDuty) : fn.list.inCharge(f.inCharge),
                      f.number,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </ListStates>
  );
  const panel = (
    <>
      {rows}
      {list.data?.capped ? <p className="mt-3 text-sm text-text-muted">{fn.list.capped}</p> : null}
    </>
  );
  return (
    <>
      <PageHeader
        title={fn.list.title}
        action={
          mayPlan && !off ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void navigate({ to: '/functions/setup' })}>
                {fn.list.setup}
              </Button>
              <Button onClick={() => void navigate({ to: '/functions/new' })}>{fn.list.add}</Button>
            </div>
          ) : undefined
        }
      >
        {fn.list.lead}
      </PageHeader>
      {off ? (
        <EmptyState title={fn.list.offTitle}>{fn.list.off}</EmptyState>
      ) : (
        <Tabs
          value={tab}
          onValueChange={setTab}
          items={[
            { value: 'coming', label: fn.list.coming, content: panel },
            { value: 'past', label: fn.list.past, content: panel },
            // The college's records, for those who plan and the principal.
            ...(mayPlan || can(me, 'functions.permit')
              ? [
                  {
                    value: 'register',
                    label: fr.register.tab,
                    content: tab === 'register' ? <RegisterPanel /> : null,
                  },
                  {
                    value: 'reports',
                    label: fr.reports.tab,
                    content: tab === 'reports' ? <ReportsPanel /> : null,
                  },
                ]
              : []),
          ]}
        />
      )}
    </>
  );
}

function Setup() {
  const queryClient = useQueryClient();
  const action = useAction();
  const [prefix, setPrefix] = useState<string>();
  const [notes, setNotes] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const setup = useQuery({
    queryKey: ['functions', 'setup'],
    queryFn: () =>
      apiJson<{ numberPrefix: string; printNotes: string; example: string; mayChange: boolean }>(
        '/api/functions/setup',
      ),
  });
  return (
    <>
      <BackLink to="/functions" label={fn.setup.back} />
      <PageHeader title={fn.setup.title} />
      {setup.error instanceof ApiError && setup.error.status < 500 ? (
        <NoPermissionState title={fn.list.noPermission} />
      ) : setup.error ? (
        <ErrorState
          title={navigator.onLine ? fn.list.unreachable : t.app.offlineAction}
          onRetry={() => void setup.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !setup.data ? (
        <LoadingList rows={2} label={fn.list.loading} />
      ) : (
        <div className="flex max-w-xl flex-col gap-4">
          <Card className="flex flex-col gap-3 p-5">
            <h2 className="font-display text-xl font-semibold">{fn.setup.numberTitle}</h2>
            <p className="text-sm text-text-muted">{fn.setup.numberLead}</p>
            <Notice>{notice}</Notice>
            <Problem>{action.error}</Problem>
            <TextField
              label={fn.setup.prefix}
              value={prefix ?? setup.data.numberPrefix}
              maxLength={40}
              disabled={!setup.data.mayChange}
              error={action.issues.numberPrefix}
              description={
                setup.data.mayChange ? fn.setup.example(setup.data.example) : fn.setup.principalOnly
              }
              onChange={(e) => setPrefix(e.target.value)}
            />
            {setup.data.mayChange ? (
              <Button
                className="self-start"
                loading={action.busy}
                disabled={prefix === undefined}
                onClick={() =>
                  void action.run(async () => {
                    await apiJson('/api/functions/setup', 'PUT', { numberPrefix: prefix ?? '' });
                    await queryClient.invalidateQueries({ queryKey: ['functions'] });
                    setPrefix(undefined);
                    setNotice(fn.setup.saved);
                  })
                }
              >
                {fn.setup.save}
              </Button>
            ) : null}
          </Card>
          <Card className="flex flex-col gap-3 p-5">
            <h2 className="font-display text-xl font-semibold">{fn.setup.notesTitle}</h2>
            <TextAreaField
              mono={false}
              label={fn.setup.notes}
              description={setup.data.mayChange ? fn.setup.notesHint : fn.setup.principalOnly}
              rows={4}
              maxLength={600}
              disabled={!setup.data.mayChange}
              value={notes ?? setup.data.printNotes}
              error={action.issues.printNotes}
              onChange={(e) => setNotes(e.target.value)}
            />
            {setup.data.mayChange ? (
              <Button
                className="self-start"
                loading={action.busy}
                disabled={notes === undefined}
                onClick={() =>
                  void action.run(async () => {
                    await apiJson('/api/functions/setup', 'PUT', {
                      numberPrefix: setup.data.numberPrefix,
                      printNotes: notes ?? '',
                    });
                    await queryClient.invalidateQueries({ queryKey: ['functions'] });
                    setNotes(undefined);
                    setNotice(fn.setup.saved);
                  })
                }
              >
                {fn.setup.saveNotes}
              </Button>
            ) : null}
          </Card>
          <DutiesCard />
          <Card className="flex flex-col gap-2 p-5">
            <h2 className="font-display text-xl font-semibold">{fn.setup.whoTitle}</h2>
            <p className="text-text-muted">{fn.setup.who}</p>
          </Card>
        </div>
      )}
    </>
  );
}

function One({ id, me }: { id: string; me: Me }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [asking, setAsking] = useState<'refuse' | 'withdraw' | 'cancel'>();
  const [reason, setReason] = useState('');
  const [copying, setCopying] = useState(false);
  const [clash, setClash] = useState<string>();
  const [tab, setTab] = useState('plan');
  // The Plan tab has changes not saved: Send would send the copy without them (audit A45).
  const [unsaved, setUnsaved] = useState(false);
  const one = useQuery({
    queryKey: ['functions', id],
    queryFn: () => apiJson<Detail | MemberDetail>(`/api/functions/${id}`),
  });
  const back = <BackLink to="/functions" label={fn.form.back} />;
  const state =
    one.error instanceof ApiError && one.error.status === 403 ? (
      <NoPermissionState title={fn.list.noPermission} />
    ) : one.error instanceof ApiError && one.error.status === 404 ? (
      <EmptyState title={fn.detail.notFound} />
    ) : one.error ? (
      <ErrorState
        title={navigator.onLine ? fn.list.unreachable : t.app.offlineAction}
        onRetry={() => void one.refetch()}
        retryLabel={t.app.retry}
      />
    ) : one.data ? null : (
      <LoadingList rows={4} label={fn.detail.loading} />
    );
  if (state || !one.data)
    return (
      <>
        {back}
        <PageHeader title={fn.list.title} />
        {state}
      </>
    );
  // Someone on its team: their own page, with nothing of the booking party.
  if (one.data.as === 'member')
    return (
      <>
        {back}
        <MemberPage f={one.data} />
      </>
    );
  const f = one.data;
  const step = (what: string, body?: object) =>
    void action.run(async () => {
      setClash(undefined);
      try {
        await apiJson(`/api/functions/${id}/${what}`, 'POST', body);
      } catch (failure) {
        // The lab was taken while this function held no booking: said, and sent only when told.
        if (what === 'send' && failure instanceof ApiError && failure.code === 'clash') {
          setClash(failure.message);
          return;
        }
        // Changed while the principal read it: the page takes the new copy before the next try.
        if (failure instanceof ApiError && failure.code === 'stale')
          await queryClient.invalidateQueries({ queryKey: ['functions'] });
        throw failure;
      }
      setAsking(undefined);
      setReason('');
      await queryClient.invalidateQueries({ queryKey: ['functions'] });
    });
  return (
    <>
      {back}
      <PageHeader eyebrow={f.number} title={[f.nature, f.partyName].filter(Boolean).join(' · ')} />
      <Card className="mb-4 flex flex-col gap-3 p-5">
        <div>
          <Standing status={f.status} changeWaiting={f.changeWaiting} />
        </div>
        <p>{fn.detail.explain(f.status, f.changeWaiting)}</p>
        {f.permitted && f.permittedAt ? (
          <p className="text-sm text-text-muted">
            {fn.detail.permittedBy(f.permittedBy, when(f.permittedAt))}
            {f.changed.length > 0 ? ` ${fn.detail.changed(f.changed.join(', '))}` : ''}
          </p>
        ) : null}
        {f.may.send && f.missing.length > 0 ? (
          <p className="text-sm text-text-muted">{fn.detail.missing(f.missing.join(', '))}</p>
        ) : f.may.send && unsaved ? (
          <p className="text-sm text-text-muted">{fn.detail.saveFirst}</p>
        ) : null}
        {f.mySeen === false && f.may.edit ? (
          <Button
            variant="secondary"
            className="self-start"
            loading={action.busy}
            onClick={() => step('seen', { changedAt: f.changedAt })}
          >
            {fn.member.markSeen}
          </Button>
        ) : null}
        <Problem>{asking ? undefined : action.error}</Problem>
        {clash ? (
          <div role="alert" className="flex flex-col gap-2 rounded-md border border-warning p-4">
            <p className="font-semibold">{fn.form.clashTitle}</p>
            <p>{clash}</p>
            <Button
              variant="secondary"
              className="self-start"
              loading={action.busy}
              onClick={() => step('send', { bookAnyway: true })}
            >
              {fn.detail.sendAnyway}
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {f.may.send ? (
            <Button
              loading={action.busy}
              disabled={f.missing.length > 0 || unsaved}
              onClick={() => step('send')}
            >
              {f.status === 'draft' ? fn.detail.send : fn.detail.sendAgain}
            </Button>
          ) : null}
          {f.may.decide ? (
            <>
              <Button
                loading={action.busy}
                onClick={() => step('decide', { decision: 'permit', updatedAt: f.updatedAt })}
              >
                {fn.detail.permit}
              </Button>
              <Button variant="secondary" onClick={() => setAsking('refuse')}>
                {fn.detail.refuse}
              </Button>
            </>
          ) : null}
          {f.may.withdraw ? (
            <Button variant="secondary" onClick={() => setAsking('withdraw')}>
              {fn.detail.withdraw}
            </Button>
          ) : null}
          {f.may.edit || f.status === 'cancelled' || f.status === 'completed' ? (
            <Button variant="ghost" onClick={() => setCopying(true)}>
              {fn.detail.copy}
            </Button>
          ) : null}
          {f.may.cancel ? (
            <Button variant="ghost" onClick={() => setAsking('cancel')}>
              {fn.detail.cancel}
            </Button>
          ) : null}
        </div>
      </Card>
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          {
            value: 'plan',
            label: fn.tabs.plan,
            // Kept while another tab is open, so what was typed is not lost (audit A45).
            keepMounted: true,
            content: (
              <Editor
                initial={fromDetail(f)}
                saved={f}
                readOnly={!f.may.edit}
                catalogueEdit={can(me, 'catalogue.edit')}
                onUnsaved={setUnsaved}
              />
            ),
          },
          {
            value: 'team',
            label: fn.tabs.teamCount(f.team.length),
            content: (
              <TeamCard
                id={f.id}
                team={f.team}
                readOnly={!f.may.edit && !f.may.correct}
                correcting={f.may.correct}
              />
            ),
          },
          {
            value: 'needs',
            label: fn.tabs.needs,
            content: (
              <NeedsCard needs={f.needs} pricePaise={f.pricePaise} issuedPaise={f.issuedPaise} />
            ),
          },
          {
            value: 'close',
            label: fr.close.tab,
            keepMounted: true,
            content: (
              // What was said last comes back from the server: the card starts again with it.
              <CloseCard
                key={f.updatedAt}
                id={f.id}
                status={f.status}
                heldOn={f.heldOn}
                team={f.team}
                actualPax={f.actualPax}
                updatedAt={f.updatedAt}
              />
            ),
          },
          {
            value: 'papers',
            label: fn.tabs.papers,
            content: <PapersCard id={f.id} number={f.number} mayEdit={f.may.edit} />,
          },
          {
            value: 'updates',
            label: fn.tabs.updates,
            content: (
              <UpdatesCard
                id={f.id}
                updates={f.updates}
                capped={f.updatesCapped}
                readOnly={!f.may.edit}
              />
            ),
          },
          {
            value: 'history',
            label: fn.detail.history,
            content: (
              <Card className="flex flex-col gap-2 p-5">
                <h2 className="font-display text-lg font-semibold">{fn.detail.history}</h2>
                <ul>
                  {f.history.map((h) => (
                    <li key={h.at + h.to} className="border-b border-border py-2 last:border-b-0">
                      <span className="font-medium">
                        {fn.detail.step(h.from ? fn.status(h.from) : null, fn.status(h.to))}
                      </span>
                      <span className="text-sm text-text-muted">
                        {' '}
                        · {when(h.at)}
                        {fn.detail.by(h.by)}
                      </span>
                      {h.reason ? <p className="text-sm">{h.reason}</p> : null}
                    </li>
                  ))}
                </ul>
              </Card>
            ),
          },
        ]}
      />
      {copying ? <CopySheet from={f} unsaved={unsaved} onClose={() => setCopying(false)} /> : null}
      <Sheet
        open={!!asking}
        onOpenChange={(open) => (open ? undefined : setAsking(undefined))}
        title={
          asking === 'refuse'
            ? fn.detail.refuse
            : asking === 'withdraw'
              ? fn.detail.withdraw
              : fn.detail.cancel
        }
        description={
          asking === 'refuse'
            ? f.changeWaiting
              ? fn.detail.refuseChangeHint
              : undefined
            : asking === 'withdraw'
              ? fn.detail.withdrawHint
              : fn.detail.cancelHint
        }
      >
        <div className="flex flex-col gap-3">
          <Problem>{action.error}</Problem>
          <TextAreaField
            mono={false}
            label={fn.detail.reason}
            description={fn.detail.reasonHint}
            value={reason}
            maxLength={500}
            rows={3}
            error={action.issues.reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            wide
            variant={asking === 'refuse' ? 'primary' : 'danger'}
            loading={action.busy}
            disabled={reason.trim().length < 3}
            onClick={() =>
              asking === 'refuse'
                ? step('decide', { decision: 'refuse', reason })
                : asking
                  ? step(asking, { reason })
                  : undefined
            }
          >
            {fn.detail.confirm}
          </Button>
        </div>
      </Sheet>
    </>
  );
}

/** The form as the screen holds it: text as typed, turned into the API's values on save. */
interface Form {
  nature: string;
  partyName: string;
  billTo: string;
  bookedBy: string;
  partyMobile: string;
  idCopyCollected: boolean;
  paymentMode: string;
  price: string;
  heldOn: string;
  startTime: string;
  endTime: string;
  bookedOn: string;
  labId: string;
  venue: string;
  seating: string;
  paxMin: string;
  paxMax: string;
  service: string;
  vips: string;
  specialArrangements: string;
  entranceExit: string;
  visitorBook: string;
  flowers: string;
  otherArrangements: string;
  note: string;
  menu: MenuLine[];
  inChargeId: string;
}
const BLANK: Form = {
  nature: '',
  partyName: '',
  billTo: '',
  bookedBy: '',
  partyMobile: '',
  idCopyCollected: false,
  paymentMode: '',
  price: '',
  heldOn: '',
  startTime: '',
  endTime: '',
  bookedOn: '',
  labId: '',
  venue: '',
  seating: '',
  paxMin: '',
  paxMax: '',
  service: '',
  vips: '',
  specialArrangements: '',
  entranceExit: '',
  visitorBook: '',
  flowers: '',
  otherArrangements: '',
  note: '',
  menu: [],
  inChargeId: '',
};
const fromDetail = (f: Detail): Form => ({
  nature: f.nature,
  partyName: f.partyName ?? '',
  billTo: f.billTo ?? '',
  bookedBy: f.bookedBy ?? '',
  partyMobile: f.partyMobile ?? '',
  idCopyCollected: f.idCopyCollected,
  paymentMode: f.paymentMode ?? '',
  price: f.pricePaise === null ? '' : String(f.pricePaise / 100),
  heldOn: f.heldOn ?? '',
  startTime: f.startTime ?? '',
  endTime: f.endTime ?? '',
  bookedOn: f.bookedOn ?? '',
  labId: f.labId ?? '',
  venue: f.venue ?? '',
  seating: f.seating ?? '',
  paxMin: f.paxMin === null ? '' : String(f.paxMin),
  paxMax: f.paxMax === null ? '' : String(f.paxMax),
  service: f.service ?? '',
  vips: f.vips ?? '',
  specialArrangements: f.specialArrangements ?? '',
  entranceExit: f.entranceExit ?? '',
  visitorBook: f.visitorBook ?? '',
  flowers: f.flowers ?? '',
  otherArrangements: f.otherArrangements ?? '',
  note: f.note ?? '',
  menu: f.menuLines,
  inChargeId: f.inChargeId,
});
/** A number of guests as typed: null when empty, NaN when it is not a whole number. */
const whole = (typed: string) => {
  const clean = typed.replace(/[,\s]/g, '');
  return clean === '' ? null : /^\d+$/.test(clean) ? Number(clean) : Number.NaN;
};
/** A price as typed, in paise: null when empty, NaN when it is not one. */
const paise = (typed: string) =>
  typed.trim() === '' ? null : (rupeesToPaise(typed) ?? Number.NaN);
/** Today on this device: the day a function being written down was booked, unless changed. */
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
};
const toBody = (f: Form) => ({
  nature: f.nature,
  partyName: f.partyName,
  billTo: f.billTo,
  bookedBy: f.bookedBy,
  partyMobile: f.partyMobile.trim() || null,
  idCopyCollected: f.idCopyCollected,
  paymentMode: f.paymentMode,
  pricePaise: paise(f.price),
  heldOn: f.heldOn || null,
  startTime: f.startTime || null,
  endTime: f.endTime || null,
  bookedOn: f.bookedOn || null,
  labId: f.labId || null,
  venue: f.labId ? null : f.venue,
  seating: f.seating,
  paxMin: whole(f.paxMin),
  paxMax: whole(f.paxMax),
  service: f.service,
  vips: f.vips,
  specialArrangements: f.specialArrangements,
  entranceExit: f.entranceExit,
  visitorBook: f.visitorBook,
  flowers: f.flowers,
  otherArrangements: f.otherArrangements,
  note: f.note,
  menu: f.menu.map(({ name, dishId, courseId, pax }) => ({ name, dishId, courseId, pax })),
  ...(f.inChargeId ? { inChargeId: f.inChargeId } : {}),
});

function Section({
  title,
  lead,
  children,
}: {
  title: string;
  lead?: string | undefined;
  children: ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div>
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        {lead ? <p className="text-sm text-text-muted">{lead}</p> : null}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
    </Card>
  );
}

/** What a customer's last function fills in. */
const RECALLED = ['bookedBy', 'billTo', 'partyMobile', 'paymentMode'] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** What was typed since `from`, laid over the newer copy `to`; every other field takes `to`. */
const overNewer = (typed: Form, from: Form, to: Form): Form => {
  const next = { ...to };
  for (const [key, value] of Object.entries(typed))
    if (!same(value, Reflect.get(from, key))) Reflect.set(next, key, value);
  return next;
};

/** The prospectus form: a new function, or one being planned (`saved`). */
function Editor({
  initial,
  saved,
  readOnly = false,
  catalogueEdit,
  onUnsaved,
}: {
  initial: Form;
  saved?: Detail;
  readOnly?: boolean;
  /** May make a dish and write its recipe from the menu. */
  catalogueEdit: boolean;
  /** Told whether the form has changes not saved. */
  onUnsaved?: (unsaved: boolean) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // `base` is the server's copy the form started from; `form` is what is on the screen.
  const [base, setBase] = useState(initial);
  const [form, setForm] = useState(initial);
  // Saved here: the next copy from the server is taken as it is.
  const [adopt, setAdopt] = useState(false);
  const [moved, setMoved] = useState(false);
  /** The customer whose details filled this form, until it is saved: then they are its own. */
  const [filled, setFilled] = useState<Customer>();
  /** The party's name as last written: emptied and written again, it is still known. */
  const [lastParty, setLastParty] = useState(initial.partyName);
  // The server's version the form started from: a newer copy is known by it, even when the server
  // left every field as it was (a trimmed space, a step, a save of the same values; review of A45).
  const [version, setVersion] = useState(saved?.updatedAt);
  // A newer copy from the server (this save, a step, a colleague's save): what was typed and not
  // saved is laid over it, never lost, and an old copy never goes over the newer one (audit A45).
  if (!same(initial, base) || saved?.updatedAt !== version) {
    const next = adopt ? initial : overNewer(form, base, initial);
    setBase(initial);
    setForm(next);
    if (next.partyName) setLastParty(next.partyName);
    setVersion(saved?.updatedAt);
    setAdopt(false);
    setMoved(!same(next, initial));
  }
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [clash, setClash] = useState<string>();
  const labs = useQuery({
    queryKey: ['labs'],
    queryFn: () => apiJson<{ id: string; name: string }[]>('/api/labs'),
    enabled: !readOnly,
  });
  const planners = useQuery({
    queryKey: ['functions', 'planners'],
    queryFn: () => apiJson<{ id: string; name: string }[]>('/api/functions/planners'),
    enabled: !readOnly,
  });
  const dirty = !same(form, base);
  useEffect(() => onUnsaved?.(dirty && !readOnly), [dirty, readOnly, onUnsaved]);
  // Saved, or known to be left: the way out is open.
  const leave = useRef(false);
  const leaving = useBlocker({
    shouldBlockFn: () => dirty && !readOnly && !leave.current,
    enableBeforeUnload: () => dirty && !readOnly && !leave.current,
    withResolver: true,
  });
  const past = useQuery({
    queryKey: ['functions', 'suggestions'],
    queryFn: () => apiJson<Past>('/api/functions/suggestions'),
    staleTime: 600_000,
    enabled: !readOnly,
  });
  // Only what is typed here is looked for, not the name the function already has.
  const customers = useCustomers(
    readOnly || form.partyName === base.partyName ? '' : form.partyName,
  );
  const field = (
    key: Exclude<keyof Form, 'idCopyCollected' | 'menu'>,
    label: string,
    more: object = {},
  ) => ({
    label,
    value: form[key],
    disabled: readOnly,
    error: issues[key === 'price' ? 'pricePaise' : key],
    onChange: (e: { target: { value: string } }) =>
      setForm((now) => ({ ...now, [key]: e.target.value })),
    ...more,
  });
  /** A line with things to choose from: the college's own words first, then the usual ones. */
  const suggest = (
    key: 'nature' | 'paymentMode' | 'venue' | 'seating' | 'service',
    label: string,
  ) => ({
    label,
    value: form[key],
    disabled: readOnly,
    error: issues[key],
    options: merged(past.data?.[key], STARTERS[key]),
    onValueChange: (value: string) => setForm((now) => ({ ...now, [key]: value })),
  });
  /** The party's name; where the contact or the bill said the same name, they follow it. */
  const setParty = (name: string) => {
    const was = lastParty;
    // Emptied to be written again: what follows it waits for the new name.
    if (name.trim()) setLastParty(name);
    const gone = filled;
    setFilled(undefined);
    setForm((now) => {
      const next = { ...now, partyName: name };
      // Another customer: nothing filled in from the one chosen before stays.
      if (gone)
        for (const key of RECALLED) if (gone[key] && next[key] === gone[key]) next[key] = '';
      if (!name.trim() || !was) return next;
      if (next.bookedBy === was) next.bookedBy = name;
      if (next.billTo === was || next.billTo.startsWith(`${was}\n`))
        next.billTo = name + next.billTo.slice(was.length);
      return next;
    });
  };
  /** A customer who came before: their last function fills what is still empty here. */
  const recall = (name: string) => {
    const was = customers.find((c) => c.partyName === name);
    if (!was) return;
    setFilled(was);
    setForm((now) => {
      const next = { ...now };
      for (const key of RECALLED) next[key] ||= was[key] ?? '';
      return next;
    });
  };
  /** Copies the party's name into a field that would say the same. */
  const sameParty = (key: 'bookedBy' | 'billTo') =>
    readOnly || !form.partyName.trim() || form[key] ? null : (
      <button
        type="button"
        className="ml-1 font-semibold text-accent-ink underline underline-offset-2"
        onClick={() => setForm((now) => ({ ...now, [key]: now.partyName.trim() }))}
      >
        {fn.form.sameParty}
      </button>
    );
  const numbers = {
    pricePaise: paise(form.price),
    paxMin: whole(form.paxMin),
    paxMax: whole(form.paxMax),
  };
  /** Said as it is typed, not only on saving. */
  const notNumber = (key: keyof typeof numbers) =>
    Number.isNaN(numbers[key]) ? { error: fn.form.badNumber } : {};
  const guests = numbers.paxMax !== null && numbers.paxMax >= 1 ? numbers.paxMax : null;
  async function save(bookAnyway: boolean) {
    const body = toBody(form);
    const bad = (['pricePaise', 'paxMin', 'paxMax'] as const).filter((k) => Number.isNaN(body[k]));
    if (bad.length > 0) {
      setIssues(Object.fromEntries(bad.map((k) => [k, fn.form.badNumber])));
      return;
    }
    setBusy(true);
    setProblem(undefined);
    setIssues({});
    setClash(undefined);
    try {
      if (saved) {
        // The page then takes the server's new copy, which starts this form again and shows
        // where the function stands now (back with the principal, if what was permitted changed).
        await apiJson(`/api/functions/${saved.id}`, 'PUT', {
          ...body,
          bookAnyway,
          updatedAt: saved.updatedAt,
        });
        setAdopt(true);
        setFilled(undefined);
        await queryClient.invalidateQueries({ queryKey: ['functions'] });
      } else {
        const made = await apiJson<{ id: string }>('/api/functions', 'POST', {
          ...body,
          bookAnyway,
        });
        void queryClient.invalidateQueries({ queryKey: ['functions'] });
        leave.current = true;
        void navigate({ to: `/functions/${made.id}` });
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === 'clash') setClash(error.message);
      // Changed since this page read it: the newer copy is taken, with what was typed over it,
      // and said so even when no field of it changed.
      else if (error instanceof ApiError && error.code === 'stale') {
        await queryClient.invalidateQueries({ queryKey: ['functions'] });
        setMoved(true);
      } else if (error instanceof ApiError) {
        setProblem(error.message);
        setIssues(error.issues);
      } else setProblem(navigator.onLine ? t.app.unreachable : t.app.offlineAction);
    } finally {
      setBusy(false);
    }
  }
  const f = fn.form;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        // A sheet opened from here (a menu line, a recipe) has a form of its own, whose submit
        // React hands up to this one: it is not to save the function.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        void save(false);
      }}
    >
      <Section title={f.when}>
        <SuggestField
          {...suggest('nature', f.nature)}
          description={readOnly ? undefined : f.natureHint}
          maxLength={80}
          required
        />
        <PickerField {...field('heldOn', f.heldOn)} type="date" />
        <PickerField {...field('startTime', f.start)} type="time" />
        <PickerField {...field('endTime', f.end)} type="time" />
        <SelectField
          label={f.lab}
          value={form.labId}
          disabled={readOnly}
          error={issues.labId}
          onChange={(e) => setForm((now) => ({ ...now, labId: e.target.value }))}
          options={[
            { value: '', label: f.elsewhere },
            ...(labs.data ?? []).map((l) => ({ value: l.id, label: l.name })),
            // A lab since archived, or the list not loaded yet: the function still names its own.
            ...(saved?.labId && !(labs.data ?? []).some((l) => l.id === saved.labId)
              ? [{ value: saved.labId, label: saved.place ?? '' }]
              : []),
          ]}
        />
        {form.labId ? null : <SuggestField {...suggest('venue', f.venue)} maxLength={120} />}
        <PickerField {...field('bookedOn', f.bookedOn)} type="date" />
        {planners.data && planners.data.length > 1 ? (
          <SelectField
            label={f.inCharge}
            value={form.inChargeId}
            disabled={readOnly}
            error={issues.inChargeId}
            onChange={(e) => setForm((now) => ({ ...now, inChargeId: e.target.value }))}
            options={[
              ...(form.inChargeId ? [] : [{ value: '', label: '' }]),
              ...planners.data.map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
        ) : null}
      </Section>
      <Section title={f.party}>
        <SuggestField
          label={f.partyName}
          description={filled ? f.filled : f.partyNameHint}
          value={form.partyName}
          disabled={readOnly}
          error={issues.partyName}
          maxLength={120}
          options={customers.map((c) => ({
            value: c.partyName,
            note: f.customerNote(c.nature, c.heldOn ? dateLabel(c.heldOn) : ''),
          }))}
          onValueChange={setParty}
          onPick={recall}
        />
        <TextField
          {...field('bookedBy', f.bookedBy)}
          description={
            <>
              {f.bookedByHint}
              {sameParty('bookedBy')}
            </>
          }
          autoComplete="off"
          maxLength={120}
        />
        <TextField
          {...field('partyMobile', f.mobile)}
          description={f.mobileHint}
          autoComplete="off"
          inputMode="tel"
          maxLength={20}
        />
        <SuggestField
          {...suggest('paymentMode', f.paymentMode)}
          description={f.paymentHint}
          maxLength={80}
        />
        <TextAreaField
          {...field('billTo', f.billTo)}
          description={
            <>
              {f.billToHint}
              {sameParty('billTo')}
            </>
          }
          className="sm:col-span-2"
          mono={false}
          autoComplete="off"
          rows={2}
          maxLength={500}
        />
        <div className="sm:col-span-2">
          {readOnly ? (
            <p className="font-medium">
              {f.idCopy}: {form.idCopyCollected ? '✓' : '—'}
            </p>
          ) : (
            <Switch
              label={f.idCopy}
              checked={form.idCopyCollected}
              onCheckedChange={(idCopyCollected) => setForm((now) => ({ ...now, idCopyCollected }))}
            />
          )}
          <p className="text-sm text-text-muted">{f.idCopyHint}</p>
        </div>
      </Section>
      <Section title={f.guests}>
        <TextField
          {...field('paxMax', f.paxMax, notNumber('paxMax'))}
          description={f.paxMaxHint}
          inputMode="numeric"
          maxLength={7}
        />
        <TextField
          {...field('paxMin', f.paxMin, notNumber('paxMin'))}
          description={f.paxMinHint}
          inputMode="numeric"
          maxLength={7}
        />
        <TextField
          {...field('price', f.price, notNumber('pricePaise'))}
          description={
            guests !== null && numbers.pricePaise
              ? f.priceTotal(
                  formatRupees(numbers.pricePaise),
                  guests,
                  formatRupees(numbers.pricePaise * guests),
                )
              : f.priceHint
          }
          inputMode="decimal"
          maxLength={14}
        />
        <SuggestField
          {...suggest('service', f.service)}
          description={readOnly ? undefined : f.choose}
          maxLength={120}
        />
        <SuggestField
          {...suggest('seating', f.seating)}
          description={readOnly ? undefined : f.choose}
          maxLength={120}
        />
        <TextField {...field('vips', f.vips)} description={f.vipsHint} maxLength={500} />
      </Section>
      <Section title={f.menu}>
        <MenuEditor
          lines={form.menu}
          onChange={(menu) => setForm((now) => ({ ...now, menu }))}
          pax={guests}
          canEditCatalogue={catalogueEdit}
          readOnly={readOnly}
          error={Object.entries(issues).find(([k]) => k.startsWith('menu'))?.[1]}
        />
      </Section>
      <Section title={f.arrangements} lead={readOnly ? undefined : f.arrangementsHint}>
        <ArrangementFields
          values={form}
          issues={issues}
          past={past.data}
          readOnly={readOnly}
          onChange={(key, value) => setForm((now) => ({ ...now, [key]: value }))}
        />
      </Section>
      <Sheet
        open={leaving.status === 'blocked'}
        onOpenChange={(open) => (open ? undefined : leaving.reset?.())}
        title={f.leaveTitle}
        description={f.leave}
      >
        <div className="flex flex-col gap-2">
          <Button wide onClick={() => leaving.reset?.()}>
            {f.stay}
          </Button>
          <Button variant="danger" wide onClick={() => leaving.proceed?.()}>
            {f.leaveAnyway}
          </Button>
        </div>
      </Sheet>
      {readOnly ? null : (
        <div className="flex flex-col gap-3">
          <Problem>{problem}</Problem>
          <Problem>{moved && dirty ? f.moved : undefined}</Problem>
          {clash ? (
            <Card className="flex flex-col gap-2 border-warning p-4" role="alert">
              <p className="font-semibold">{f.clashTitle}</p>
              <p>{clash}</p>
              <Button
                type="button"
                variant="secondary"
                className="self-start"
                loading={busy}
                onClick={() => void save(true)}
              >
                {f.bookAnyway}
              </Button>
            </Card>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={busy} disabled={saved ? !dirty : !form.nature.trim()}>
              {saved ? f.save : f.create}
            </Button>
            {dirty && saved ? <span className="text-sm text-text-muted">{f.notSaved}</span> : null}
          </div>
        </div>
      )}
    </form>
  );
}
