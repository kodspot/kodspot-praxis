// Import (J1.3) and export, in Excel or CSV: check the rows first (nothing is written), then
// import the new ones. A second run of the same file finds everyone already there. The export is
// the college's list in the same columns (Kishan, 9 Dec 2026).
import { Badge, Button, Card, NoPermissionState, PageHeader, TextAreaField } from '@praxis/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Download, FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { Problem, useAction, useRecheck } from '../action.tsx';
import { apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { download, MAX_FILE_BYTES, readWorkbook, today } from '../excel.ts';
import { peopleCsv, peopleWorkbook, type ExportedPerson, type Programme } from '../people-excel.ts';
import { p } from '../messages-people.ts';
import { BackLink } from '../back-link.tsx';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';

interface Report {
  rows: {
    line: number;
    status: 'new' | 'exists' | 'error';
    name: string;
    problems: string[];
    warnings?: string[];
  }[];
  created: number;
  existing: number;
  errors: number;
}

const programmes = async () =>
  (await apiJson<{ programmes: Programme[] }>('/api/academic')).programmes;

const TONE = { new: 'success', exists: 'neutral', error: 'danger' } as const;

export default function ImportScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const exporter = useAction(recheck);
  const [csv, setCsv] = useState('');
  const [report, setReport] = useState<Report>();
  const [done, setDone] = useState<Report>();
  const [showHere, setShowHere] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  if (!can(me, 'people.manage')) {
    return (
      <Shell data={data} me={me} active="people">
        <PageHeader title={p.importer.title} />
        <NoPermissionState title={p.importer.noPermission} />
      </Shell>
    );
  }

  const fresh = report?.rows.filter((r) => r.status === 'new').length ?? 0;
  const here = report?.rows.filter((r) => r.status === 'exists').length ?? 0;
  const toFix = report?.rows.filter((r) => r.status === 'error').length ?? 0;
  // Rows to fix first, then the new ones; those already here only on request (Kishan, 15 Dec 2026:
  // a problem was lost among 26 rows already here).
  const order = { error: 0, new: 1, exists: 2 } as const;
  const shown = (report?.rows ?? [])
    .filter((r) => showHere || r.status !== 'exists')
    .toSorted((x, y) => order[x.status] - order[y.status] || x.line - y.line);
  const check = () =>
    void action.run(async () => {
      setDone(undefined);
      setShowHere(false);
      setReport(await apiJson<Report>('/api/people/import/check', 'POST', { csv }));
    });
  const template = () =>
    void action.run(async () =>
      download(peopleWorkbook([], await programmes()), p.importer.templateFile),
    );
  const exportNow = () =>
    void exporter.run(async () => {
      const { people } = await apiJson<{ people: ExportedPerson[] }>('/api/people/export', 'POST');
      await download(peopleWorkbook(people, await programmes()), p.importer.exportFile(today()));
    });
  // A workbook is read here and shown as rows in the box, as a CSV file is.
  async function choose(picked: File) {
    setReport(undefined);
    setDone(undefined);
    action.setError(undefined);
    if (picked.size > MAX_FILE_BYTES) return action.setError(p.importer.tooBig);
    if (!picked.name.toLowerCase().endsWith('.xlsx')) return setCsv(await picked.text());
    const sheets = await readWorkbook(picked).catch(() => undefined);
    if (!sheets) return action.setError(p.importer.notExcel);
    const rows = peopleCsv(sheets);
    if (rows === undefined) return action.setError(p.importer.noSheet);
    setCsv(rows);
  }
  const importNow = () =>
    void action.run(async () => {
      const result = await apiJson<Report>('/api/people/import', 'POST', { csv });
      setDone(result);
      setReport(undefined);
      await queryClient.invalidateQueries({ queryKey: ['people'] });
    });

  return (
    <Shell data={data} me={me} active="people">
      <BackLink to="/people" label={t.nav.backTo(t.nav.people)} />
      <PageHeader title={p.importer.title}>{p.importer.lead}</PageHeader>
      <Card className="flex flex-col gap-4 p-6">
        <p className="text-sm text-text-muted">{p.importer.columns}</p>
        <div className="flex flex-col gap-1">
          <Button variant="secondary" onClick={template}>
            <Download aria-hidden className="size-4" />
            {p.importer.template}
          </Button>
          <p className="text-sm text-text-muted">{p.importer.templateHint}</p>
        </div>
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            event.target.value = '';
            if (chosen) void choose(chosen);
          }}
        />
        <Button variant="secondary" onClick={() => file.current?.click()}>
          <FileUp aria-hidden className="size-4" />
          {p.importer.file}
        </Button>
        <TextAreaField
          label={p.importer.paste}
          value={csv}
          onChange={(e) => {
            setCsv(e.target.value);
            setReport(undefined);
          }}
          spellCheck={false}
        />
        {action.error ? (
          <p
            role="alert"
            className="rounded-md bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
          >
            {action.error}
          </p>
        ) : null}
        <Button onClick={check} loading={action.busy && !report} disabled={!csv.trim()}>
          {p.importer.check}
        </Button>
      </Card>

      {done ? (
        <Card className="mt-6 p-6" role="status">
          <h2 className="font-display text-xl font-semibold">{p.importer.doneTitle}</h2>
          <p className="mt-2 text-text-muted">{p.importer.done(done.created)}</p>
        </Card>
      ) : null}

      {report ? (
        <section className="mt-6" aria-labelledby="report-title">
          <h2 id="report-title" className="mb-1 font-display text-xl font-semibold">
            {p.importer.reportTitle}
          </h2>
          <p role="status" className="mb-1 font-semibold">
            {p.importer.summary(toFix, fresh, here)}
          </p>
          {toFix > 0 ? <p className="mb-3 text-sm text-text-muted">{p.importer.fixHint}</p> : null}
          <Card className="px-4">
            <ul>
              {shown.map((r) => (
                <li
                  key={r.line}
                  className="flex items-start gap-3 border-b border-border py-3 last:border-b-0"
                >
                  <span className="tabular w-14 shrink-0 text-sm text-text-muted">
                    {p.importer.line} {r.line}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{r.name || '—'}</span>
                    {r.problems.map((problem) => (
                      <span key={problem} className="block text-sm text-danger">
                        {problem}
                      </span>
                    ))}
                    {(r.warnings ?? []).map((warning) => (
                      <span key={warning} className="block text-sm text-text-muted">
                        {warning}
                      </span>
                    ))}
                  </span>
                  <Badge tone={TONE[r.status]}>{p.importer[r.status]}</Badge>
                </li>
              ))}
            </ul>
          </Card>
          {here > 0 && !showHere ? (
            <Button variant="ghost" className="mt-2" onClick={() => setShowHere(true)}>
              {p.importer.showHere(here)}
            </Button>
          ) : null}
          {fresh > 0 ? (
            <Button size="lg" wide className="mt-4" loading={action.busy} onClick={importNow}>
              {p.importer.importNow(fresh)}
            </Button>
          ) : (
            <p className="mt-4 text-text-muted">{p.importer.nothing}</p>
          )}
        </section>
      ) : null}
      <section aria-labelledby="export-title" className="mt-8">
        <h2 id="export-title" className="mb-2 font-display text-xl font-semibold">
          {p.importer.exportTitle}
        </h2>
        <Card className="flex flex-col gap-3 p-6">
          <p className="text-sm text-text-muted">{p.importer.exportHint}</p>
          <Problem>{exporter.error}</Problem>
          <Button variant="secondary" loading={exporter.busy} onClick={exportNow}>
            <Download aria-hidden className="size-4" />
            {p.importer.export}
          </Button>
        </Card>
      </section>
      {recheck.sheet}
    </Shell>
  );
}
