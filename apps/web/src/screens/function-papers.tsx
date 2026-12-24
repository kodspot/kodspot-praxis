// A function's prospectus in the browser (Phase 23c): issue the plan as a numbered version, print
// a version (or the working plan, marked as such), and tick the version whose signed copy is on
// file.
import { Badge, Button, Card, ErrorState, LoadingList, Switch } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Problem, useAction } from '../action.tsx';
import { apiJson } from '../api.ts';
import { fn } from '../messages-functions.ts';
import { t } from '../messages.ts';
import { saveFile } from '../save-file.ts';

interface Versions {
  versions: {
    no: number;
    issuedAt: string;
    issuedBy: string;
    signedAt: string | null;
    signedBy: string | null;
  }[];
  inForce: boolean;
  pending: boolean;
  mayIssue: boolean;
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

export function PapersCard({
  id,
  number,
  mayEdit,
}: {
  id: string;
  number: string;
  mayEdit: boolean;
}) {
  const p = fn.papers;
  const queryClient = useQueryClient();
  const action = useAction();
  const papers = useQuery({
    queryKey: ['functions', id, 'versions'],
    queryFn: () => apiJson<Versions>(`/api/functions/${id}/versions`),
  });
  const file = number.replaceAll(/[^A-Za-z0-9]+/g, '-');
  const print = (version?: number) =>
    void action.run(() =>
      saveFile(
        `/api/functions/${id}/prospectus${version ? `?version=${version}` : ''}`,
        `prospectus-${file}${version ? `-v${version}` : '-draft'}.pdf`,
        p.notSaved,
      ),
    );
  const change = (work: () => Promise<unknown>) =>
    void action.run(async () => {
      await work();
      await queryClient.invalidateQueries({ queryKey: ['functions', id] });
    });
  if (papers.error)
    return (
      <ErrorState
        title={navigator.onLine ? fn.list.unreachable : t.app.offlineAction}
        onRetry={() => void papers.refetch()}
        retryLabel={t.app.retry}
      />
    );
  if (!papers.data) return <LoadingList rows={2} label={fn.list.loading} />;
  const { versions, inForce, pending, mayIssue } = papers.data;
  const latest = versions.at(-1)?.no ?? 0;
  return (
    <Card className="flex flex-col gap-4 p-5">
      <p className="text-sm text-text-muted">{p.lead}</p>
      <Problem>{action.error}</Problem>
      {versions.length > 0 && !inForce ? <p className="font-medium">{p.notInForce}</p> : null}
      <p>{versions.length === 0 ? p.none : pending ? p.pending(latest) : p.upToDate(latest)}</p>
      <div className="flex flex-wrap gap-2">
        {mayIssue ? (
          <Button
            loading={action.busy}
            onClick={() => change(() => apiJson(`/api/functions/${id}/issue`, 'POST'))}
          >
            {p.issue(latest + 1)}
          </Button>
        ) : null}
        <Button variant="secondary" disabled={action.busy} onClick={() => print()}>
          {p.printPlan}
        </Button>
      </div>
      {versions.length === 0 ? null : (
        <ul className="flex flex-col divide-y divide-border">
          {versions.toReversed().map((v) => (
            <li key={v.no} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2 font-semibold">
                  {p.version(v.no)}
                  {/* In force only while it is the plan as permitted now: the paper says the same. */}
                  {v.no === latest && inForce && !pending ? (
                    <Badge tone="success">{p.current}</Badge>
                  ) : null}
                  {v.no < latest ? <Badge>{p.replaced}</Badge> : null}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={action.busy}
                  onClick={() => print(v.no)}
                >
                  {p.print}
                  <span className="sr-only"> {p.version(v.no)}</span>
                </Button>
              </div>
              <p className="text-sm text-text-muted">{p.issued(when(v.issuedAt), v.issuedBy)}</p>
              {mayEdit ? (
                <Switch
                  label={p.signed(v.no)}
                  checked={v.signedAt !== null}
                  onCheckedChange={(signed) =>
                    change(() =>
                      apiJson(`/api/functions/${id}/versions/${v.no}/signed`, 'POST', { signed }),
                    )
                  }
                />
              ) : (
                <p>{v.signedAt ? p.signedYes(v.no) : p.signedNo(v.no)}</p>
              )}
              {v.signedAt && v.signedBy ? (
                <p className="text-sm text-text-muted">
                  {p.signedBy(when(v.signedAt), v.signedBy)}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {versions.length > 0 && !versions.some((v) => v.no === latest && v.signedAt) ? (
        <p className="text-sm text-text-muted">{p.unsigned(latest)}</p>
      ) : null}
    </Card>
  );
}
