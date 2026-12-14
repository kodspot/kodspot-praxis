// The academic structure (J1): programmes, batches, semesters, subjects and who teaches a batch.
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  SelectField,
  Sheet,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAction, useRecheck } from '../action.tsx';
import { ApiError, apiJson, can, field, type Bootstrap, type Me } from '../api.ts';
import { p } from '../messages-people.ts';
import { s as sy } from '../messages-sessions.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { academicQuery, peopleQuery } from './people.tsx';
import { LabsCard } from './labs-card.tsx';
import { SyllabusSheet } from './syllabus.tsx';
import { dateLabel } from '../dates.ts';

type Form =
  | { kind: 'programme' }
  | { kind: 'batch'; programmeId: string }
  | { kind: 'subject'; programmeId: string }
  | { kind: 'term'; batchId: string }
  | { kind: 'teacher'; batchId: string };

const TITLES = {
  programme: p.academic.addProgramme,
  batch: p.academic.addBatch,
  subject: p.academic.addSubject,
  term: p.academic.addTerm,
  teacher: p.academic.addTeacher,
};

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

  let body;
  if (!allowed || (academic.error instanceof ApiError && academic.error.status === 403)) {
    body = <NoPermissionState title={p.academic.noPermission} />;
  } else if (academic.isPending) {
    body = <LoadingList rows={3} label={p.academic.loading} />;
  } else if (academic.error) {
    body = (
      <ErrorState
        title={navigator.onLine ? p.academic.unreachable : t.app.offlineAction}
        onRetry={() => void academic.refetch()}
        retryLabel={t.app.retry}
      />
    );
  } else if (academic.data.programmes.length === 0) {
    body = (
      <EmptyState
        title={p.academic.emptyTitle}
        action={manage ? add({ kind: 'programme' }, p.academic.addProgramme) : null}
      >
        {p.academic.empty}
      </EmptyState>
    );
  } else {
    body = (
      <div className="flex flex-col gap-6">
        {academic.data.programmes.map((pr) => (
          <Card key={pr.id} className="flex flex-col gap-4 p-6">
            <div>
              <h2 className="font-display text-xl font-semibold">{pr.name}</h2>
              <p className="text-sm text-text-muted">
                {pr.code} · {pr.durationSemesters} {p.academic.semesterNo.toLowerCase()}s
              </p>
            </div>
            <ul className="flex flex-col divide-y divide-border">
              {pr.batches.map((b) => (
                <li key={b.id} className="flex flex-col gap-2 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold">{b.name}</span>
                    <span className="text-sm text-text-muted">
                      {p.academic.students(b.students)}
                    </span>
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
                              disabled={removal.busy}
                              onClick={() => removeTeacher(b.id, f.userId)}
                            >
                              {p.academic.removeTeacher}
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-text-muted">{p.academic.noTeachers}</p>
                  )}
                  {b.terms.length > 0 ? (
                    <p className="tabular text-sm text-text-muted">
                      {b.terms
                        .map(
                          (term) =>
                            `${p.academic.semesterN(term.semesterNo)}: ${dateLabel(term.startsOn)} – ${dateLabel(term.endsOn)}`,
                        )
                        .join(' · ')}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-1">
                    {add({ kind: 'term', batchId: b.id }, p.academic.addTerm)}
                    {add({ kind: 'teacher', batchId: b.id }, p.academic.addTeacher)}
                  </div>
                </li>
              ))}
            </ul>
            {pr.subjects.length > 0 ? (
              <div>
                <h3 className="mb-1 font-semibold">{p.academic.subjects}</h3>
                {manage ? (
                  <ul className="flex flex-col">
                    {pr.subjects.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm text-text-muted">{`${s.code} ${s.name} · ${p.academic.semesterN(s.semesterNo)}`}</span>
                        <Button variant="ghost" onClick={() => setSyllabus(s)}>
                          {sy.syllabus.open}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-text-muted">
                    {pr.subjects
                      .map((s) => `${s.code} ${s.name} (${p.academic.semesterN(s.semesterNo)})`)
                      .join(' · ')}
                  </p>
                )}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-1">
              {add({ kind: 'batch', programmeId: pr.id }, p.academic.addBatch)}
              {add({ kind: 'subject', programmeId: pr.id }, p.academic.addSubject)}
            </div>
          </Card>
        ))}
      </div>
    );
  }

  return (
    <Shell data={data} me={me} active="academic">
      <PageHeader
        title={p.academic.title}
        action={
          manage && academic.data?.programmes.length ? (
            <Button onClick={() => setForm({ kind: 'programme' })}>
              <Plus aria-hidden className="size-4" />
              {p.academic.addProgramme}
            </Button>
          ) : null
        }
      >
        {p.academic.lead}
      </PageHeader>
      {removal.error ? (
        <p
          role="alert"
          className="mb-4 rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
        >
          {removal.error}
        </p>
      ) : null}
      {body}
      {manage ? <LabsCard /> : null}
      {form ? <FormSheet form={form} onClose={() => setForm(undefined)} /> : null}
      {syllabus ? (
        <SyllabusSheet subject={syllabus} onClose={() => setSyllabus(undefined)} />
      ) : null}
    </Shell>
  );
}

function FormSheet({ form, onClose }: { form: Form; onClose: () => void }) {
  const queryClient = useQueryClient();
  // Adding a teacher needs a fresh passkey or code check; the sheet asks for it and tries again.
  const recheck = useRecheck();
  const action = useAction(recheck);
  // Only those who can teach: a whole college would pass the list's cap.
  const people = useQuery({
    ...peopleQuery({ role: 'professor,principal' }),
    enabled: form.kind === 'teacher',
  });
  const teachers = (people.data?.items ?? []).map((x) => ({ value: x.id, label: x.name }));
  const { issues } = action;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const n = (name: string) => Number(field(f, name));
    const request: [string, object] =
      form.kind === 'programme'
        ? [
            '/api/academic/programmes',
            { name: field(f, 'name'), code: field(f, 'code'), durationSemesters: n('semesters') },
          ]
        : form.kind === 'batch'
          ? [
              '/api/academic/batches',
              {
                programmeId: form.programmeId,
                name: field(f, 'name'),
                startYear: n('startYear'),
                courseEndsOn: field(f, 'endsOn'),
              },
            ]
          : form.kind === 'subject'
            ? [
                '/api/academic/subjects',
                {
                  programmeId: form.programmeId,
                  semesterNo: n('semester'),
                  code: field(f, 'code'),
                  name: field(f, 'name'),
                },
              ]
            : form.kind === 'term'
              ? [
                  '/api/academic/terms',
                  {
                    batchId: form.batchId,
                    semesterNo: n('semester'),
                    startsOn: field(f, 'startsOn'),
                    endsOn: field(f, 'endsOn'),
                  },
                ]
              : [`/api/academic/batches/${form.batchId}/faculty`, { userId: field(f, 'userId') }];
    void action.run(async () => {
      await apiJson(request[0], 'POST', request[1]);
      await queryClient.invalidateQueries({ queryKey: ['academic'] });
      onClose();
    });
  }

  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())} title={TITLES[form.kind]}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {form.kind === 'programme' ? (
          <>
            <TextField label={p.academic.programmeName} name="name" required error={issues.name} />
            <TextField label={p.academic.code} name="code" required error={issues.code} />
            <TextField
              label={p.academic.semesters}
              name="semesters"
              type="number"
              min={1}
              max={12}
              defaultValue={8}
              required
              error={issues.durationSemesters}
            />
          </>
        ) : null}
        {form.kind === 'batch' ? (
          <>
            <TextField label={p.academic.batchName} name="name" required error={issues.name} />
            <TextField
              label={p.academic.startYear}
              name="startYear"
              type="number"
              min={2000}
              max={2100}
              defaultValue={new Date().getFullYear()}
              required
              error={issues.startYear}
            />
            <TextField
              label={p.academic.endsOn}
              name="endsOn"
              type="date"
              required
              error={issues.courseEndsOn}
            />
          </>
        ) : null}
        {form.kind === 'subject' ? (
          <>
            <TextField label={p.academic.subjectName} name="name" required error={issues.name} />
            <TextField label={p.academic.code} name="code" required error={issues.code} />
            <TextField
              label={p.academic.semesterNo}
              name="semester"
              type="number"
              min={1}
              max={12}
              required
              error={issues.semesterNo}
            />
          </>
        ) : null}
        {form.kind === 'term' ? (
          <>
            <TextField
              label={p.academic.semesterNo}
              name="semester"
              type="number"
              min={1}
              max={12}
              required
              error={issues.semesterNo}
            />
            <TextField
              label={p.academic.startsOn}
              name="startsOn"
              type="date"
              required
              error={issues.startsOn}
            />
            <TextField
              label={p.academic.termEnds}
              name="endsOn"
              type="date"
              required
              error={issues.endsOn}
            />
          </>
        ) : null}
        {form.kind === 'teacher' ? (
          <SelectField
            label={p.academic.teacher}
            name="userId"
            options={teachers}
            error={issues.userId}
          />
        ) : null}
        {form.kind === 'teacher' && people.data?.capped ? (
          <p role="status" className="text-sm text-text-muted">
            {p.academic.teachersCapped}
          </p>
        ) : null}
        {action.error ? (
          <p
            role="alert"
            className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
          >
            {action.error}
          </p>
        ) : null}
        <Button type="submit" size="lg" wide loading={action.busy}>
          {p.academic.save}
        </Button>
      </form>
      {recheck.sheet}
    </Sheet>
  );
}
