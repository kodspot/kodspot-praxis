// Students asking to mark attendance from a new phone (Kishan, 15 Dec 2026): the principal and the
// professors of the student's batch approve or decline here. A notification opens this page.
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { at } from '../messages-attendance.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';

interface PhoneRequest {
  id: string;
  student: { id: string; name: string; urn: string | null; batch: string | null };
  requestedAt: string;
}

const r = at.requests;
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
export const phoneRequestsQuery = {
  queryKey: ['attendance', 'phone-requests'],
  queryFn: () => apiJson<PhoneRequest[]>('/api/attendance/device/requests'),
};

export default function PhoneRequestsScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const allowed = can(me, 'attendance.manage');
  const requests = useQuery({ ...phoneRequestsQuery, enabled: allowed });
  const [notice, setNotice] = useState<string>();
  let body;
  if (!allowed || (requests.error instanceof ApiError && requests.error.status === 403))
    body = <NoPermissionState title={r.noPermission} />;
  else if (requests.isPending) body = <LoadingList rows={2} label={r.loading} />;
  else if (requests.error)
    body = (
      <ErrorState
        title={navigator.onLine ? r.unreachable : t.app.offlineAction}
        onRetry={() => void requests.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (requests.data.length === 0)
    body = <EmptyState title={r.emptyTitle}>{r.empty}</EmptyState>;
  else
    body = (
      <ul className="flex flex-col gap-4">
        {requests.data.map((x) => (
          <li key={x.id}>
            <Answer request={x} onDone={setNotice} />
          </li>
        ))}
      </ul>
    );
  return (
    <Shell data={data} me={me} active="people">
      <PageHeader title={r.title}>{r.lead}</PageHeader>
      <Notice>{notice}</Notice>
      {body}
    </Shell>
  );
}

function Answer({ request, onDone }: { request: PhoneRequest; onDone: (done: string) => void }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const answer = (approve: boolean) =>
    void action.run(async () => {
      await apiJson(
        `/api/attendance/device/requests/${request.id}/${approve ? 'approve' : 'decline'}`,
        'POST',
        approve ? undefined : { reason: reason.trim() || undefined },
      );
      onDone(approve ? r.approved(request.student.name) : r.declined(request.student.name));
      await queryClient.invalidateQueries({ queryKey: ['attendance', 'phone-requests'] });
      await queryClient.invalidateQueries({ queryKey: ['inbox'] });
    });
  const who = [request.student.urn, request.student.batch].filter(Boolean).join(' · ');
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div>
        <h2 className="font-display text-lg font-semibold">{request.student.name}</h2>
        <p className="text-sm text-text-muted">
          {who ? `${who} · ` : ''}
          {r.asked(when(request.requestedAt))}
        </p>
      </div>
      <p className="text-sm text-text-muted">{r.check}</p>
      <Problem>{action.error}</Problem>
      {declining ? (
        <>
          <TextField
            label={r.reason}
            description={r.reasonHint}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" loading={action.busy} onClick={() => answer(false)}>
              {r.decline}
            </Button>
            <Button variant="ghost" onClick={() => setDeclining(false)}>
              {r.back}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button loading={action.busy} onClick={() => answer(true)}>
            {r.approve}
          </Button>
          <Button variant="secondary" disabled={action.busy} onClick={() => setDeclining(true)}>
            {r.decline}
          </Button>
        </div>
      )}
    </Card>
  );
}
