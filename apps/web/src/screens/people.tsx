// People (J1): the list, adding a person, and one person's details, batch, sign-in, permissions
// and parent letter. Loaded only when opened.
import {
  Avatar,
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
  Switch,
  TextField,
} from '@praxis/ui';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Copy, FileSpreadsheet, Smartphone, UserPlus } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState, type FormEvent } from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { ApiError, apiJson, can, field, type Bootstrap, type Me } from '../api.ts';
import { p } from '../messages-people.ts';
import { rm } from '../messages-removal.ts';
import { BulkSheet, RemovalSection } from './people-removal.tsx';
import { inviteTrouble } from '../invite-state.ts';
import { avatarProps, personPhoto, type Picture } from '../picture.ts';
import { PersonProfile } from './profile.tsx';
import { Release } from './release-phone.tsx';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { FunctionLog } from './function-records.tsx';

export interface Person {
  id: string;
  name: string;
  email: string;
  urn: string | null;
  roles: string[];
  status: string;
  minor: boolean;
  batch: { id: string; name: string } | null;
  invite: string | null;
  /** When a deletion in its grace becomes erasure (J12.2). */
  deletionScheduledFor: string | null;
  /** Their photo (by id) or avatar, as the college allows and they consented. */
  picture?: Picture;
}

export interface Structure {
  programmes: {
    id: string;
    name: string;
    code: string;
    durationSemesters: number;
    batches: {
      id: string;
      name: string;
      startYear: number;
      courseEndsOn: string;
      students: number;
      faculty: { userId: string; name: string }[];
      terms: { id: string; semesterNo: number; startsOn: string; endsOn: string }[];
    }[];
    subjects: { id: string; code: string; name: string; semesterNo: number }[];
  }[];
}

/** The people the list may show: at most 200, by name, and whether there are more (PEOPLE_CAP). */
export const peopleQuery = (filter: { q?: string; role?: string } = {}) => ({
  queryKey: ['people', filter.q ?? '', filter.role ?? ''],
  queryFn: () =>
    apiJson<{ items: Person[]; capped: boolean }>(
      `/api/people?${new URLSearchParams(Object.entries(filter).filter(([, v]) => v))}`,
    ),
});
export const academicQuery = {
  queryKey: ['academic'],
  queryFn: () => apiJson<Structure>('/api/academic'),
};

export function batchOptions(structure: Structure | undefined) {
  return (
    structure?.programmes.flatMap((pr) =>
      pr.batches.map((b) => ({ value: b.id, label: `${pr.code} · ${b.name}` })),
    ) ?? []
  );
}

/** A form value, or undefined when left empty, so optional fields are simply not sent. */
const optional = (form: FormData, name: string) => field(form, name).trim() || undefined;

const toneOf = (status: string) =>
  status === 'active'
    ? 'success'
    : status === 'invited'
      ? 'accent'
      : status === 'blocked'
        ? 'danger'
        : 'neutral';

function OneTimePassword({ value, onDone }: { value: string; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-text-muted">{p.form.oneTimeLead}</p>
      <p className="tabular rounded-md bg-surface-sunken p-4 text-center font-mono text-xl tracking-wider">
        {value}
      </p>
      <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(value)}>
        <Copy aria-hidden className="size-4" />
        {p.form.copy}
      </Button>
      <Button size="lg" wide onClick={onDone}>
        {p.form.done}
      </Button>
    </div>
  );
}

export default function PeopleScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const navigate = useNavigate();
  const allowed = can(me, 'people.read');
  const manage = can(me, 'people.manage');
  const [search, setSearch] = useState('');
  // The server searches everyone; the list shows at most 200 (SECURITY.md: staff lists are capped).
  // Cut to what the API takes (100): a longer search would be refused, and stuck on the error.
  const q = useDeferredValue(search.trim().slice(0, 100));
  const people = useQuery({
    ...peopleQuery(q ? { q } : {}),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });
  const academic = useQuery({ ...academicQuery, enabled: can(me, 'academic.read') });
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState<Person>();
  // Several at once (J12.4).
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<'block' | 'delete'>();
  const toggle = (id: string) =>
    setChosen((all) => {
      const next = new Set(all);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const others = (people.data?.items ?? []).filter((x) => x.id !== me.id);
  // The newest copy while the list has them; the last one seen once a search no longer finds them
  // (say, after their email was changed), so the sheet stays open with its result.
  const open = opened ? (others.find((x) => x.id === opened.id) ?? opened) : undefined;

  let body;
  if (!allowed || (people.error instanceof ApiError && people.error.status === 403)) {
    body = <NoPermissionState title={p.people.noPermission} />;
  } else if (people.isPending) {
    body = <LoadingList rows={4} label={p.people.loading} />;
  } else if (people.error) {
    body = (
      <ErrorState
        title={navigator.onLine ? p.people.unreachable : t.app.offlineAction}
        onRetry={() => void people.refetch()}
        retryLabel={t.app.retry}
      />
    );
  } else if (others.length === 0 && !q) {
    body = (
      <EmptyState
        title={p.people.emptyTitle}
        action={
          manage ? (
            <Button onClick={() => setAdding(true)}>
              <UserPlus aria-hidden className="size-4" />
              {p.people.add}
            </Button>
          ) : null
        }
      >
        {manage ? p.people.empty : p.people.emptyProfessor}
      </EmptyState>
    );
  } else {
    body = (
      <>
        <TextField
          label={p.people.search}
          type="search"
          maxLength={100}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="mb-4"
        />
        {manage && chosen.size > 0 ? (
          <Card className="mb-3 flex flex-wrap items-center gap-2 p-3">
            <span className="flex-1 font-medium" role="status">
              {rm.bulk.selected(chosen.size)}
            </span>
            <Button variant="secondary" onClick={() => setBulk('block')}>
              {rm.bulk.block}
            </Button>
            <Button variant="danger" onClick={() => setBulk('delete')}>
              {rm.bulk.delete}
            </Button>
            <Button variant="ghost" onClick={() => setChosen(new Set())}>
              {rm.bulk.clear}
            </Button>
          </Card>
        ) : null}
        {people.data?.capped ? (
          <p role="status" className="mb-3 text-sm text-text-muted">
            {q ? p.people.manyMatch : p.people.firstOnly}
          </p>
        ) : null}
        {others.length === 0 ? (
          <EmptyState title={p.people.noMatch} />
        ) : (
          <Card className="px-4">
            <ul>
              {others.map((x) => (
                <li
                  key={x.id}
                  className="flex items-center gap-3 border-b border-border last:border-b-0"
                >
                  {manage ? (
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-accent"
                      aria-label={rm.bulk.select(x.name)}
                      checked={chosen.has(x.id)}
                      onChange={() => toggle(x.id)}
                    />
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setOpened(x)}
                    // flex-1, not w-full: the checkbox beside it takes its share of the row.
                    className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2.5 text-left disabled:cursor-default"
                  >
                    <Avatar name={x.name} {...avatarProps(x.picture, personPhoto(x.id))} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{x.name}</span>
                      {/* URN and batch first, where a phone screen does not cut them off. */}
                      {x.roles.includes('student') ? (
                        <span className="tabular block truncate text-sm font-medium">
                          {[x.urn ?? p.person.noUrn, x.batch?.name ?? p.people.noBatch].join(' · ')}
                        </span>
                      ) : null}
                      <span className="block truncate text-sm text-text-muted">{x.email}</span>
                    </span>
                    {x.minor ? <Badge tone="warning">{p.people.minor}</Badge> : null}
                    {inviteTrouble(x.invite) ? (
                      <Badge tone="danger">
                        {inviteTrouble(x.invite) === 'spam'
                          ? p.people.inviteSpam
                          : p.people.inviteFailed}
                      </Badge>
                    ) : null}
                    <Badge tone={toneOf(x.status)}>{p.people.status[x.status] ?? x.status}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </>
    );
  }

  return (
    <Shell data={data} me={me} active="people">
      <PageHeader
        title={p.people.title}
        action={
          manage ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void navigate({ to: '/people/import' })}>
                <FileSpreadsheet aria-hidden className="size-4" />
                {p.people.import}
              </Button>
              <Button onClick={() => setAdding(true)}>
                <UserPlus aria-hidden className="size-4" />
                {p.people.add}
              </Button>
            </div>
          ) : null
        }
      >
        {manage ? p.people.lead : p.people.leadProfessor}
      </PageHeader>
      {can(me, 'attendance.manage') ? <PhoneRequestsLink /> : null}
      {body}
      {manage ? (
        <AddPersonSheet
          open={adding}
          onOpenChange={setAdding}
          batches={batchOptions(academic.data)}
        />
      ) : null}
      {bulk ? (
        <BulkSheet
          action={bulk}
          ids={[...chosen]}
          onClose={(done) => {
            setBulk(undefined);
            if (done) setChosen(new Set());
          }}
        />
      ) : null}
      {open ? (
        manage ? (
          <PersonSheet
            me={me}
            person={open}
            batches={batchOptions(academic.data)}
            onClose={() => setOpened(undefined)}
          />
        ) : (
          // A professor: the student's profile, read only (for an emergency in the kitchen).
          <Sheet
            open
            onOpenChange={(next) => (next ? undefined : setOpened(undefined))}
            title={open.name}
            description={open.email}
          >
            <div className="flex flex-col gap-6">
              <PersonSummary person={open} />
              <PersonProfile personId={open.id} />
              {open.roles.includes('student') && can(me, 'attendance.manage') ? (
                <PhoneSection person={open} />
              ) : null}
            </div>
          </Sheet>
        )
      ) : null}
    </Shell>
  );
}

function AddPersonSheet({
  open,
  onOpenChange,
  batches,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  batches: { value: string; label: string }[];
}) {
  const queryClient = useQueryClient();
  // Adding a professor straight onto a batch needs a fresh check, like adding a teacher.
  const recheck = useRecheck();
  const { busy, error, issues, run } = useAction(recheck);
  const [role, setRole] = useState('student');
  const [oneTime, setOneTime] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // The note is at the top and the button at the bottom: show it (Kishan, 15 Dec 2026).
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice) top.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [notice]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const student = role === 'student';
    void run(async () => {
      const made = await apiJson<{ oneTimePassword?: string }>('/api/people', 'POST', {
        name: field(form, 'name'),
        email: field(form, 'email'),
        role,
        urn: student ? optional(form, 'urn') : undefined,
        dateOfBirth: student ? optional(form, 'dateOfBirth') : undefined,
        batchId: optional(form, 'batchId'),
        onboarding: field(form, 'onboarding') || 'invite',
      });
      await queryClient.invalidateQueries({ queryKey: ['people'] });
      formElement.reset();
      if (made.oneTimePassword) setOneTime(made.oneTimePassword);
      else setNotice(p.form.invited);
    });
  }

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setOneTime(undefined);
      setNotice(undefined);
    }
  };

  return (
    <Sheet open={open} onOpenChange={close} title={oneTime ? p.form.oneTimeTitle : p.people.add}>
      {oneTime ? (
        <OneTimePassword value={oneTime} onDone={() => close(false)} />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div ref={top} role="status">
            <Notice>{notice}</Notice>
          </div>
          <SelectField
            label={p.form.role}
            name="role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            options={[
              { value: 'student', label: p.form.student },
              { value: 'professor', label: p.form.professor },
              { value: 'stores_manager', label: p.form.storesManager },
              { value: 'chef', label: p.form.chef },
            ]}
          />
          <TextField
            label={p.form.name}
            name="name"
            autoComplete="off"
            required
            error={issues.name}
          />
          <TextField label={p.form.email} name="email" type="email" required error={issues.email} />
          {role === 'student' ? (
            <>
              <TextField
                label={p.form.urn}
                name="urn"
                description={p.form.urnHint}
                error={issues.urn}
              />
              <PickerField
                label={p.form.birth}
                name="dateOfBirth"
                type="date"
                description={p.form.birthHint}
                error={issues.dateOfBirth}
              />
            </>
          ) : null}
          <SelectField
            label={p.form.batch}
            name="batchId"
            options={[{ value: '', label: p.form.noBatch }, ...batches]}
            error={issues.batchId}
          />
          <SelectField
            label={p.form.onboarding}
            name="onboarding"
            options={[
              { value: 'invite', label: p.form.invite },
              { value: 'password', label: p.form.password },
            ]}
          />
          <Problem>{error}</Problem>
          <Button type="submit" size="lg" wide loading={busy}>
            {p.form.save}
          </Button>
        </form>
      )}
      {recheck.sheet}
    </Sheet>
  );
}

interface Grant {
  id: string;
  permission: string;
  effect: 'allow' | 'deny';
  validUntil: string | null;
  revokedAt: string | null;
}

interface Privacy {
  minor: boolean;
  purposes: { key: string; on: boolean; locked: boolean; parentGiven: boolean }[];
}

function PersonSheet({
  me,
  person,
  batches,
  onClose,
}: {
  me: Me;
  person: Person;
  batches: { value: string; label: string }[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const details = useAction(recheck);
  const access = useAction(recheck);
  const [notice, setNotice] = useState<string>();
  const [oneTime, setOneTime] = useState<string>();
  const student = person.roles.includes('student');
  const professor = person.roles.includes('professor');
  // Another principal is KodSpot support's to sign out, block or delete (audit A56).
  const principal = person.roles.includes('principal') && person.id !== me.id;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['people'] });
  const resend = (
    <Button
      variant="secondary"
      loading={access.busy}
      onClick={() =>
        void access.run(async () => {
          await apiJson(`/api/people/${person.id}/invite`, 'POST');
          await refresh();
          setNotice(p.person.resent);
        })
      }
    >
      {p.person.resend}
    </Button>
  );

  function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const changes = {
      ...(field(form, 'name') !== person.name ? { name: field(form, 'name') } : {}),
      ...(field(form, 'email') !== person.email ? { email: field(form, 'email') } : {}),
      ...((optional(form, 'urn') ?? null) !== person.urn
        ? { urn: optional(form, 'urn') ?? null }
        : {}),
      ...(optional(form, 'dateOfBirth') ? { dateOfBirth: optional(form, 'dateOfBirth') } : {}),
    };
    void details.run(async () => {
      await apiJson(`/api/people/${person.id}`, 'PATCH', changes);
      await refresh();
      setNotice(p.person.changes);
    });
  }

  function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const batchId = field(new FormData(event.currentTarget), 'batchId');
    void details.run(async () => {
      await apiJson(`/api/people/${person.id}/batch`, 'POST', { batchId });
      await refresh();
      setNotice(p.person.moved);
    });
  }

  return (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={oneTime ? p.form.oneTimeTitle : person.name}
      description={oneTime ? undefined : person.email}
    >
      {oneTime ? (
        <OneTimePassword value={oneTime} onDone={() => setOneTime(undefined)} />
      ) : (
        <div className="flex flex-col gap-8">
          <Notice>{notice}</Notice>
          <PersonSummary person={person} />
          <PersonProfile personId={person.id} />
          <FunctionLog userId={person.id} quiet />
          {student && can(me, 'attendance.manage') ? <PhoneSection person={person} /> : null}
          <form onSubmit={saveDetails} className="flex flex-col gap-4" noValidate>
            <h3 className="font-display text-lg font-semibold">{p.person.edit}</h3>
            <TextField
              label={p.form.name}
              name="name"
              defaultValue={person.name}
              error={details.issues.name}
            />
            <TextField
              label={p.form.email}
              name="email"
              type="email"
              defaultValue={person.email}
              error={details.issues.email}
            />
            {student ? (
              <>
                <TextField
                  label={p.form.urn}
                  name="urn"
                  defaultValue={person.urn ?? ''}
                  error={details.issues.urn}
                />
                <PickerField
                  label={p.form.birth}
                  name="dateOfBirth"
                  type="date"
                  description={p.form.birthHint}
                  error={details.issues.dateOfBirth}
                />
              </>
            ) : null}
            <Problem>{details.error}</Problem>
            <Button type="submit" variant="secondary" loading={details.busy}>
              {p.person.saveChanges}
            </Button>
          </form>

          {student ? (
            <form onSubmit={move} className="flex flex-col gap-4">
              <h3 className="font-display text-lg font-semibold">{p.person.batchTitle}</h3>
              <SelectField
                label={p.form.batch}
                name="batchId"
                defaultValue={person.batch?.id ?? batches[0]?.value}
                options={batches}
              />
              <Button type="submit" variant="secondary" disabled={batches.length === 0}>
                {p.person.move}
              </Button>
            </form>
          ) : null}

          {principal ? (
            <section className="flex flex-col gap-3">
              <h3 className="font-display text-lg font-semibold">{p.person.access}</h3>
              <p className="text-sm text-text-muted">{p.person.byOperator}</p>
              {person.status === 'invited' ? (
                <>
                  <Problem>{access.error}</Problem>
                  {resend}
                </>
              ) : null}
            </section>
          ) : (
            <>
              <section className="flex flex-col gap-3">
                <h3 className="font-display text-lg font-semibold">{p.person.access}</h3>
                <Problem>{access.error}</Problem>
                {resend}
                <Button
                  variant="ghost"
                  onClick={() =>
                    void access.run(async () => {
                      const made = await apiJson<{ oneTimePassword: string }>(
                        `/api/people/${person.id}/one-time-password`,
                        'POST',
                      );
                      setOneTime(made.oneTimePassword);
                    })
                  }
                >
                  {p.person.newPassword}
                </Button>
                {person.id !== me.id && person.status === 'active' ? (
                  <div className="flex flex-col gap-1">
                    <Button
                      variant="ghost"
                      loading={access.busy}
                      onClick={() =>
                        void access.run(async () => {
                          await apiJson(`/api/people/${person.id}/second-step/reset`, 'POST');
                          setNotice(p.person.secondStepDone);
                        })
                      }
                    >
                      {p.person.secondStep}
                    </Button>
                    <p className="text-xs text-text-muted">{p.person.secondStepHint}</p>
                  </div>
                ) : null}
              </section>

              <RemovalSection person={person} recheck={recheck} />
            </>
          )}

          {professor && can(me, 'permissions.manage') ? (
            <Grants person={person} recheck={recheck} />
          ) : null}
          {student && person.minor && can(me, 'consent.record') ? (
            <ParentLetter person={person} />
          ) : null}
        </div>
      )}
      {recheck.sheet}
    </Sheet>
  );
}

function Grants({ person, recheck }: { person: Person; recheck: ReturnType<typeof useRecheck> }) {
  const queryClient = useQueryClient();
  const key = ['grants', person.id];
  const grants = useQuery({
    queryKey: key,
    queryFn: () => apiJson<Grant[]>(`/api/people/${person.id}/grants`),
  });
  const action = useAction(recheck);
  // Professors edit the catalogue by default (Kishan, 14 Dec 2026): the switch shows that, and
  // turning it off takes it away from this person only (a deny grant); on again revokes the deny.
  const denied = grants.data?.find(
    (g) =>
      g.permission === 'catalogue.edit' &&
      g.effect === 'deny' &&
      !g.revokedAt &&
      (!g.validUntil || new Date(g.validUntil) > new Date()),
  );
  const toggle = (on: boolean) =>
    void action.run(async () => {
      if (on && denied)
        await apiJson(`/api/people/${person.id}/grants/${denied.id}/revoke`, 'POST');
      else if (!on)
        await apiJson(`/api/people/${person.id}/grants`, 'POST', {
          permission: 'catalogue.edit',
          effect: 'deny',
        });
      await queryClient.invalidateQueries({ queryKey: key });
    });
  // The stores (Phase 21b): a professor sees or keeps them only when the principal allows it.
  const allowed = (permission: string) =>
    grants.data?.find(
      (g) =>
        g.permission === permission &&
        g.effect === 'allow' &&
        !g.revokedAt &&
        (!g.validUntil || new Date(g.validUntil) > new Date()),
    );
  const storesGrant = (permissions: string[], on: boolean) =>
    void action.run(async () => {
      for (const permission of permissions) {
        const grant = allowed(permission);
        if (on && !grant)
          await apiJson(`/api/people/${person.id}/grants`, 'POST', { permission, effect: 'allow' });
        else if (!on && grant)
          await apiJson(`/api/people/${person.id}/grants/${grant.id}/revoke`, 'POST');
      }
      await queryClient.invalidateQueries({ queryKey: key });
    });
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-display text-lg font-semibold">{p.person.grantsTitle}</h3>
      {grants.isPending ? (
        <LoadingList rows={1} label={p.person.grantsTitle} />
      ) : grants.error ? (
        <ErrorState
          title={t.app.unreachable}
          onRetry={() => void grants.refetch()}
          retryLabel={t.app.retry}
        />
      ) : (
        <>
          <Switch label={p.person.catalogue} checked={!denied} onCheckedChange={toggle} />
          <p className="text-sm text-text-muted">{p.person.catalogueHint}</p>
          <Switch
            label={p.person.storesManage}
            checked={!!allowed('stores.manage')}
            onCheckedChange={(on) =>
              storesGrant(on ? ['stores.read', 'stores.manage'] : ['stores.manage'], on)
            }
          />
          <p className="text-sm text-text-muted">{p.person.storesManageHint}</p>
          <Switch
            label={p.person.storesRead}
            checked={!!allowed('stores.read') || !!allowed('stores.manage')}
            onCheckedChange={(on) =>
              storesGrant(on ? ['stores.read'] : ['stores.manage', 'stores.read'], on)
            }
          />
          <p className="text-sm text-text-muted">{p.person.storesReadHint}</p>
          <Switch
            label={p.person.functionsManage}
            checked={!!allowed('functions.manage')}
            onCheckedChange={(on) => storesGrant(['functions.read', 'functions.manage'], on)}
          />
          <p className="text-sm text-text-muted">{p.person.functionsManageHint}</p>
        </>
      )}
      <Problem>{action.error}</Problem>
    </section>
  );
}

function ParentLetter({ person }: { person: Person }) {
  const queryClient = useQueryClient();
  const key = ['privacy', person.id];
  const privacy = useQuery({
    queryKey: key,
    queryFn: () => apiJson<Privacy>(`/api/people/${person.id}/privacy`),
  });
  // Each switch starts from what the latest letter said: a letter that adds one purpose never
  // withdraws the others (audit A55).
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  const [verified, setVerified] = useState(false);
  const [notice, setNotice] = useState<string>();
  const action = useAction();
  function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const letterOn = field(new FormData(event.currentTarget), 'letterOn');
    void action.run(async () => {
      await apiJson(`/api/people/${person.id}/parent-letter`, 'POST', {
        letterOn,
        verified,
        purposes: (privacy.data?.purposes ?? []).map((x) => ({
          purpose: x.key,
          given: wanted[x.key] ?? x.parentGiven,
        })),
      });
      await queryClient.invalidateQueries({ queryKey: key });
      setNotice(p.person.recorded);
    });
  }
  return (
    <form onSubmit={record} className="flex flex-col gap-3">
      <h3 className="font-display text-lg font-semibold">{p.person.letterTitle}</h3>
      <p className="text-text-muted">{p.person.letterLead}</p>
      <Notice>{notice}</Notice>
      {privacy.isPending ? (
        <LoadingList rows={2} label={p.person.letterTitle} />
      ) : privacy.error ? (
        <ErrorState
          title={t.app.unreachable}
          onRetry={() => void privacy.refetch()}
          retryLabel={t.app.retry}
        />
      ) : (
        privacy.data.purposes.map((x) => (
          <div key={x.key}>
            <Switch
              label={p.person.purposes[x.key] ?? x.key}
              checked={wanted[x.key] ?? x.parentGiven}
              onCheckedChange={(on) => setWanted((w) => ({ ...w, [x.key]: on }))}
            />
            <p className="text-xs text-text-muted">{x.on ? p.person.nowOn : p.person.nowOff}</p>
          </div>
        ))
      )}
      <PickerField
        label={p.person.letterOn}
        name="letterOn"
        type="date"
        required
        error={action.issues.letterOn}
      />
      <Switch label={p.person.verified} checked={verified} onCheckedChange={setVerified} />
      <Problem>{action.error}</Problem>
      <Button type="submit" variant="secondary" disabled={!verified} loading={action.busy}>
        {p.person.record}
      </Button>
    </form>
  );
}

/** Who this is, at a glance (Kishan, 15 Dec 2026): picture, role and state, URN and batch. */
function PersonSummary({ person }: { person: Person }) {
  const student = person.roles.includes('student');
  const role = student
    ? p.form.student
    : person.roles.includes('principal')
      ? p.person.principal
      : person.roles.includes('stores_manager')
        ? p.form.storesManager
        : person.roles.includes('chef')
          ? p.form.chef
          : p.form.professor;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center gap-4">
        <Avatar
          name={person.name}
          className="size-16 text-xl"
          {...avatarProps(person.picture, personPhoto(person.id))}
        />
        <div className="flex flex-wrap gap-2">
          <Badge tone="neutral">{role}</Badge>
          <Badge tone={toneOf(person.status)}>
            {p.people.status[person.status] ?? person.status}
          </Badge>
          {person.minor ? <Badge tone="warning">{p.people.minor}</Badge> : null}
        </div>
      </div>
      <dl className="grid grid-cols-[minmax(6.5rem,auto)_1fr] gap-x-4 gap-y-3 rounded-md bg-surface-sunken p-4">
        {student ? (
          <>
            <dt className="text-sm text-text-muted">{p.form.urn}</dt>
            <dd className={person.urn ? 'tabular font-semibold' : 'text-text-muted'}>
              {person.urn ?? p.person.noUrn}
            </dd>
            <dt className="text-sm text-text-muted">{p.form.batch}</dt>
            <dd className={person.batch ? 'font-medium' : 'text-text-muted'}>
              {person.batch?.name ?? p.people.noBatch}
            </dd>
          </>
        ) : null}
        <dt className="text-sm text-text-muted">{p.form.email}</dt>
        <dd className="min-w-0 break-words">
          <a
            href={`mailto:${person.email}`}
            className="text-accent-ink underline underline-offset-4"
          >
            {person.email}
          </a>
        </dd>
      </dl>
    </section>
  );
}

/** The student's attendance phone: released here for a lost or new one (J6.4). */
function PhoneSection({ person }: { person: Person }) {
  const [releasing, setReleasing] = useState(false);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-display text-lg font-semibold">{p.person.phoneTitle}</h3>
      <p className="text-sm text-text-muted">{p.person.phoneLead}</p>
      <Button variant="secondary" className="w-fit" onClick={() => setReleasing(true)}>
        {p.person.phoneRelease}
      </Button>
      {releasing ? <Release student={person} onClose={() => setReleasing(false)} /> : null}
    </section>
  );
}

/** Students waiting for a new attendance phone, one tap from here (Phase 17d). */
function PhoneRequestsLink() {
  const navigate = useNavigate();
  const waiting = useQuery({
    queryKey: ['attendance', 'phone-requests'],
    queryFn: () => apiJson<unknown[]>('/api/attendance/device/requests'),
  });
  const n = waiting.data?.length ?? 0;
  if (n === 0) return null;
  return (
    <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 border-warning/40 p-4">
      <span className="flex items-center gap-2 font-semibold">
        <Smartphone aria-hidden className="size-5 text-warning" />
        {p.person.phoneRequests(n)}
      </span>
      <Button variant="secondary" onClick={() => void navigate({ to: '/phone-requests' })}>
        {p.person.phoneRequestsOpen}
      </Button>
    </Card>
  );
}
