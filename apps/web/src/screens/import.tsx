// CSV import (J1.3): check the rows first (nothing is written), then import the new ones. A second
// run of the same file finds everyone already there.
import { Badge, Button, Card, NoPermissionState, PageHeader, TextAreaField } from '@praxis/ui';
import { useQueryClient } from '@tanstack/react-query';
import { FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { useAction, useRecheck } from '../action.tsx';
import { apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { p } from '../messages-people.ts';
import { BackLink } from '../back-link.tsx';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';

interface Report {
  rows: { line: number; status: 'new' | 'exists' | 'error'; name: string; problems: string[] }[];
  created: number;
  existing: number;
  errors: number;
}

const TONE = { new: 'success', exists: 'neutral', error: 'danger' } as const;

export default function ImportScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [csv, setCsv] = useState('');
  const [report, setReport] = useState<Report>();
  const [done, setDone] = useState<Report>();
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
  const check = () =>
    void action.run(async () => {
      setDone(undefined);
      setReport(await apiJson<Report>('/api/people/import/check', 'POST', { csv }));
    });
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
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            if (chosen) void chosen.text().then(setCsv);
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
          <h2 id="report-title" className="mb-3 font-display text-xl font-semibold">
            {p.importer.reportTitle}
          </h2>
          <Card className="px-4">
            <ul>
              {report.rows.map((r) => (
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
                  </span>
                  <Badge tone={TONE[r.status]}>{p.importer[r.status]}</Badge>
                </li>
              ))}
            </ul>
          </Card>
          {fresh > 0 ? (
            <Button size="lg" wide className="mt-4" loading={action.busy} onClick={importNow}>
              {p.importer.importNow(fresh)}
            </Button>
          ) : (
            <p className="mt-4 text-text-muted">{p.importer.nothing}</p>
          )}
        </section>
      ) : null}
      {recheck.sheet}
    </Shell>
  );
}
