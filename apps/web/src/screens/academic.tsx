// The academic structure (J1): programmes, batches, semesters, subjects and who teaches a batch.
// Each can be corrected or removed (Kishan, 15 Dec 2026), and every form says what it is for.
import {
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
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Problem, useAction, useRecheck } from '../action.tsx';
import { ApiError, apiJson, can, changedOnly, field, type Bootstrap, type Me } from '../api.ts';
import { p } from '../messages-people.ts';
import { s as sy } from '../messages-sessions.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { academicQuery, peopleQuery, type Structure } from './people.tsx';
import { LabsCard } from './labs-card.tsx';
import { SyllabusSheet } from './syllabus.tsx';
import { dateLabel } from '../dates.ts';

type Programme = Structure['programmes'][number];
type Batch = Programme['batches'][number];
type Term = Batch['terms'][number];
type Subject = Programme['subjects'][number];

type Form =
  | { kind: 'programme'; programme?: Programme }
  | { kind: 'batch'; programme: Programme; batch?: Batch }
  | { kind: 'subject'; programme: Programme; subject?: Subject }
  | { kind: 'term'; programme: Programme; batch: Batch; term?: Term }
  | { kind: 'teacher'; batchId: string };

const a = p.academic;

function title(form: Form): string {
  if (form.kind === 'programme') return form.programme ? a.editProgramme : a.addProgramme;
  if (form.kind === 'batch') return form.batch ? a.editBatch : a.addBatch;
  if (form.kind === 'subject') return form.subject ? a.editSubject : a.addSubject;
  if (form.kind === 'term') return form.term ? a.editTerm(form.term.semesterNo) : a.addTerm;
  return a.addTeacher;
}

const semesters = (count: number, taken: number[] = []) =>
  Array.from({ length: count }, (_, i) => i + 1)
    .filter((n) => !taken.includes(n))
    .map((n) => ({ value: String(n), label: a.semesterN(n) }));

export default function AcademicScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const allowed = can(me, 'academic.read');
  const manage = can(me, 'academic.manage');
  const academic = useQuery({ ...academicQuery, enabled: allowed });
  const [form, setForm] = useState<Form>();
  const [syllabus, setSyllabus] = useState<{ id: string; code: string; name: string }>();
  const queryClient = useQueryClient();
  const removal = useAction();
  const removeTeacher = (batchId: string, userId: string) =>
    void removal.run(async () => {
      await apiJson(`/api/academic/batches/${batchId}/faculty/${userId}/remove`, 'POST');
      await queryClient.invalidateQueries({ queryKey: ['academic'] });
    });

  const add = (next: Form, label: string) =>
    manage ? (
      <Button variant="ghost" onClick={() => setForm(next)}>
        <Plus aria-hidden className="size-4" />
        {label}
      </Button>
    ) : null;
  const edit = (next: Form, name: string) =>
    manage ? (
      <Button variant="ghost" size="sm" onClick={() => setForm(next)}>
        <Pencil aria-hidden className="size-4" />
        {a.edit}
        <span className="sr-only"> {name}</span>
      </Button>
    ) : null;

  let body;
  if (!allowed || (academic.error instanceof ApiError && academic.error.status === 403)) {
    body = <NoPermissionState title={a.noPermission} />;
  } else if (academic.isPending) {
    body = <LoadingList rows={3} label={a.loading} />;
  } else if (academic.error) {
    body = (
      <ErrorState
        title={navigator.onLine ? a.unreachable : t.app.offlineAction}
        onRetry={() => void academic.refetch()}
        retryLabel={t.app.retry}
      />
    );
  } else if (academic.data.programmes.length === 0) {
    body = (
      <EmptyState
        title={a.emptyTitle}
        action={manage ? add({ kind: 'programme' }, a.addProgramme) : null}
      >
        {a.empty}
      </EmptyState>
    );
  } else {
    body = (
      <div className="flex flex-col gap-6">
        {academic.data.programmes.map((pr) => (
          <Card
            key={pr.id}
            role="region"
            aria-labelledby={`programme-${pr.id}`}
            className="flex flex-col gap-4 p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 id={`programme-${pr.id}`} className="font-display text-xl font-semibold">
                  {pr.name}
                </h2>
                <p className="text-sm text-text-muted">
                  {pr.code} · {pr.durationSemesters} {a.semesterNo.toLowerCase()}s
                </p>
              </div>
              {edit({ kind: 'programme', programme: pr }, pr.name)}
            </div>
            <ul className="flex flex-col divide-y divide-border">
              {pr.batches.map((b) => (
                <li key={b.id} className="flex flex-col gap-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {b.name}
                      <span className="ml-2 text-sm font-normal text-text-muted">
                        {a.students(b.students)}
                      </span>
                    </span>
                    {edit({ kind: 'batch', programme: pr, batch: b }, b.name)}
                  </div>
                  {b.faculty.length > 0 ? (
                    <ul className="flex flex-wrap gap-2">
                      {b.faculty.map((f) => (
                        <li
                          key={f.userId}
                          className="flex items-center gap-1 text-sm text-text-muted"
                        >
                          {f.name}
                          {manage ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={removal.busy}
                              onClick={() => removeTeacher(b.id, f.userId)}
                            >
                              {a.removeTeacher}
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-text-muted">{a.noTeachers}</p>
                  )}
                  {b.terms.length > 0 ? (
                    <ul className="flex flex-wrap gap-2">
                      {b.terms.map((term) => {
                        const label = `${a.semesterN(term.semesterNo)}: ${dateLabel(term.startsOn)} – ${dateLabel(term.endsOn)}`;
                        return (
                          <li key={term.id}>
                            {manage ? (
                              <button
                                type="button"
                                className="tabular min-h-9 rounded-pill border border-border px-3 text-sm text-text-muted hover:bg-surface-sunken"
                                onClick={() =>
                                  setForm({ kind: 'term', programme: pr, batch: b, term })
                                }
                              >
                                {label}
                              </button>
                            ) : (
                              <span className="tabular text-sm text-text-muted">{label}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                  <div className="flex flex-wrap gap-1">
                    {b.terms.length < pr.durationSemesters
                      ? add({ kind: 'term', programme: pr, batch: b }, a.addTerm)
                      : null}
                    {add({ kind: 'teacher', batchId: b.id }, a.addTeacher)}
                  </div>
                </li>
              ))}
            </ul>
            {pr.subjects.length > 0 ? (
              <div>
                <h3 className="mb-1 font-semibold">{a.subjects}</h3>
                {manage ? (
                  <ul className="flex flex-col">
                    {pr.subjects.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm text-text-muted">{`${s.code} ${s.name} · ${a.semesterN(s.semesterNo)}`}</span>
                        <span className="flex flex-wrap gap-1">
                          {edit({ kind: 'subject', programme: pr, subject: s }, s.name)}
                          <Button variant="ghost" size="sm" onClick={() => setSyllabus(s)}>
                            {sy.syllabus.open}
                          </Button>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-text-muted">
                    {pr.subjects
                      .map((s) => `${s.code} ${s.name} (${a.semesterN(s.semesterNo)})`)
                      .join(' · ')}
                  </p>
                )}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-1">
              {add({ kind: 'batch', programme: pr }, a.addBatch)}
              {add({ kind: 'subject', programme: pr }, a.addSubject)}
            </div>
          </Card>
        ))}
      </div>
    );
  }

  return (
    <Shell data={data} me={me} active="academic">
      <PageHeader
        title={a.title}
        action={
          manage && academic.data?.programmes.length ? (
            <Button onClick={() => setForm({ kind: 'programme' })}>
              <Plus aria-hidden className="size-4" />
              {a.addProgramme}
            </Button>
          ) : null
        }
      >
        {a.lead}
      </PageHeader>
      {manage ? (
        <details className="mb-6 rounded-lg border border-border bg-surface-raised px-5 py-4">
          <summary className="cursor-pointer font-semibold">{a.howTitle}</summary>
          <ol className="mt-3 flex list-decimal flex-col gap-2 pl-5 text-sm text-text-muted">
            {a.how.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </details>
      ) : null}
      <Problem>{removal.error}</Problem>
      {body}
      {manage ? <LabsCard /> : null}
      {form ? <FormSheet form={form} onClose={() => setForm(undefined)} /> : null}
      {syllabus ? (
        <SyllabusSheet subject={syllabus} onClose={() => setSyllabus(undefined)} />
      ) : null}
    </Shell>
  );
}

/** What the form sends: the address, the method and the fields; a change sends only what changed. */
function request(form: Form, f: FormData): [string, 'POST' | 'PATCH', object] {
  const n = (name: string) => Number(field(f, name));
  if (form.kind === 'programme') {
    const body = {
      name: field(f, 'name'),
      code: field(f, 'code'),
      durationSemesters: n('semesters'),
    };
    return form.programme
      ? [
          `/api/academic/programmes/${form.programme.id}`,
          'PATCH',
          changedOnly(body, form.programme),
        ]
      : ['/api/academic/programmes', 'POST', body];
  }
  if (form.kind === 'batch') {
    const body = {
      name: field(f, 'name'),
      startYear: n('startYear'),
      courseEndsOn: field(f, 'endsOn'),
    };
    return form.batch
      ? [`/api/academic/batches/${form.batch.id}`, 'PATCH', changedOnly(body, form.batch)]
      : ['/api/academic/batches', 'POST', { programmeId: form.programme.id, ...body }];
  }
  if (form.kind === 'subject') {
    const body = { semesterNo: n('semester'), code: field(f, 'code'), name: field(f, 'name') };
    return form.subject
      ? [`/api/academic/subjects/${form.subject.id}`, 'PATCH', changedOnly(body, form.subject)]
      : ['/api/academic/subjects', 'POST', { programmeId: form.programme.id, ...body }];
  }
  if (form.kind === 'term') {
    const dates = { startsOn: field(f, 'startsOn'), endsOn: field(f, 'endsOn') };
    return form.term
      ? [`/api/academic/terms/${form.term.id}`, 'PATCH', changedOnly(dates, form.term)]
      : [
          '/api/academic/terms',
          'POST',
          { batchId: form.batch.id, semesterNo: n('semester'), ...dates },
        ];
  }
  return [`/api/academic/batches/${form.batchId}/faculty`, 'POST', { userId: field(f, 'userId') }];
}

/** Where a remove goes, and what it says first; nothing for a new item or a teacher. */
function removalOf(form: Form): { url: string; label: string; note: string } | undefined {
  if (form.kind === 'programme' && form.programme)
    return {
      url: `/api/academic/programmes/${form.programme.id}/archive`,
      label: a.removeProgramme,
      note: a.removeProgrammeNote,
    };
  if (form.kind === 'batch' && form.batch)
    return {
      url: `/api/academic/batches/${form.batch.id}/archive`,
      label: a.removeBatch,
      note: a.removeBatchNote,
    };
  if (form.kind === 'subject' && form.subject)
    return {
      url: `/api/academic/subjects/${form.subject.id}/archive`,
      label: a.removeSubject,
      note: a.removeSubjectNote,
    };
  if (form.kind === 'term' && form.term)
    return {
      url: `/api/academic/terms/${form.term.id}/remove`,
      label: a.removeTerm,
      note: a.removeTermNote,
    };
  return undefined;
}

function FormSheet({ form, onClose }: { form: Form; onClose: () => void }) {
  const queryClient = useQueryClient();
  // Adding a teacher needs a fresh passkey or code check; the sheet asks for it and tries again.
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [confirming, setConfirming] = useState(false);
  // Asked to confirm a course end: the confirmation sends the form as it is now, never the date the
  // warning was about (audit A14). Any change to the form asks to save again first.
  const [retention, setRetention] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Only those who can teach: a whole college would pass the list's cap.
  const people = useQuery({
    ...peopleQuery({ role: 'professor,principal' }),
    enabled: form.kind === 'teacher',
  });
  const teachers = (people.data?.items ?? []).map((x) => ({ value: x.id, label: x.name }));
  const { issues } = action;
  const remove = removalOf(form);
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ['academic'] });
    onClose();
  };

  function send(element: HTMLFormElement, confirmRetention: boolean) {
    const [url, method, body] = request(form, new FormData(element));
    setRetention(false);
    void action.run(async () => {
      // Nothing changed: nothing to send.
      if (method === 'PATCH' && Object.keys(body).length === 0) return done();
      try {
        await apiJson(url, method, confirmRetention ? { ...body, confirmRetention: true } : body);
      } catch (failure) {
        // A course end that brings students' records near their erasure: asked once more.
        if (failure instanceof ApiError && failure.code === 'confirm_retention') setRetention(true);
        throw failure;
      }
      await done();
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send(event.currentTarget, false);
  }

  const freeSemesters =
    form.kind === 'term' && !form.term
      ? semesters(
          form.programme.durationSemesters,
          form.batch.terms.map((x) => x.semesterNo),
        )
      : [];

  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())} title={title(form)}>
      <form
        ref={formRef}
        onSubmit={submit}
        onChange={() => setRetention(false)}
        className="flex flex-col gap-4"
        noValidate
      >
        {form.kind === 'programme' ? (
          <>
            <TextField
              label={a.programmeName}
              name="name"
              required
              defaultValue={form.programme?.name}
              description={a.programmeHint}
              error={issues.name}
            />
            <TextField
              label={a.code}
              name="code"
              required
              defaultValue={form.programme?.code}
              description={a.programmeCodeHint}
              error={issues.code}
            />
            <TextField
              label={a.semesters}
              name="semesters"
              type="number"
              inputMode="numeric"
              min={1}
              max={12}
              defaultValue={form.programme?.durationSemesters ?? 8}
              required
              description={a.semestersHint}
              error={issues.durationSemesters}
            />
          </>
        ) : null}
        {form.kind === 'batch' ? (
          <>
            <TextField
              label={a.batchName}
              name="name"
              required
              defaultValue={form.batch?.name}
              description={a.batchNameHint}
              error={issues.name}
            />
            <TextField
              label={a.startYear}
              name="startYear"
              type="number"
              inputMode="numeric"
              min={2000}
              max={2100}
              defaultValue={form.batch?.startYear ?? new Date().getFullYear()}
              required
              description={a.startYearHint}
              error={issues.startYear}
            />
            <PickerField
              label={a.endsOn}
              name="endsOn"
              type="date"
              required
              defaultValue={form.batch?.courseEndsOn}
              description={a.endsOnHint}
              error={issues.courseEndsOn}
            />
          </>
        ) : null}
        {form.kind === 'subject' ? (
          <>
            <TextField
              label={a.subjectName}
              name="name"
              required
              defaultValue={form.subject?.name}
              description={a.subjectNameHint}
              error={issues.name}
            />
            <TextField
              label={a.code}
              name="code"
              required
              defaultValue={form.subject?.code}
              description={a.subjectCodeHint}
              error={issues.code}
            />
            <SelectField
              label={a.semesterNo}
              name="semester"
              defaultValue={String(form.subject?.semesterNo ?? 1)}
              options={semesters(form.programme.durationSemesters)}
              description={a.subjectSemesterHint}
              error={issues.semesterNo}
            />
          </>
        ) : null}
        {form.kind === 'term' ? (
          <>
            <p className="text-sm text-text-muted">{a.termLead}</p>
            {form.term ? null : freeSemesters.length > 0 ? (
              <SelectField
                label={a.semesterNo}
                name="semester"
                options={freeSemesters}
                description={a.termSemesterHint}
                error={issues.semesterNo}
              />
            ) : (
              <p className="text-sm font-medium">{a.noSemesterLeft}</p>
            )}
            <PickerField
              label={a.startsOn}
              name="startsOn"
              type="date"
              required
              defaultValue={form.term?.startsOn}
              error={issues.startsOn}
            />
            <PickerField
              label={a.termEnds}
              name="endsOn"
              type="date"
              required
              defaultValue={form.term?.endsOn}
              error={issues.endsOn}
            />
          </>
        ) : null}
        {form.kind === 'teacher' ? (
          <SelectField
            label={a.teacher}
            name="userId"
            options={teachers}
            description={a.teacherHint}
            error={issues.userId}
          />
        ) : null}
        {form.kind === 'teacher' && people.data?.capped ? (
          <p role="status" className="text-sm text-text-muted">
            {a.teachersCapped}
          </p>
        ) : null}
        <Problem>{action.error}</Problem>
        {retention && action.error ? (
          <Button
            variant="danger"
            loading={action.busy}
            onClick={() => (formRef.current ? send(formRef.current, true) : undefined)}
          >
            {a.confirmCourseEnd}
          </Button>
        ) : null}
        <Button type="submit" size="lg" wide loading={action.busy}>
          {a.save}
        </Button>
      </form>
      {remove ? (
        <div className="mt-6 flex flex-col gap-2 border-t border-border pt-4">
          <p className="text-sm text-text-muted">{remove.note}</p>
          {confirming ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="danger"
                loading={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await apiJson(remove.url, 'POST');
                    await done();
                  })
                }
              >
                {a.confirmRemove}
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                {a.cancel}
              </Button>
            </div>
          ) : (
            <Button variant="ghost" onClick={() => setConfirming(true)}>
              {remove.label}
            </Button>
          )}
        </div>
      ) : null}
      {recheck.sheet}
    </Sheet>
  );
}
