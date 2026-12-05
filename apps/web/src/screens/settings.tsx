// The principal's settings (J7.3, J7.4, J9.4): whether reviews carry ratings and marks, what
// students see of them, the marks maximum, and which work students may share. Loaded when first
// opened.
import {
  Button,
  Card,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  Switch,
  TextField,
} from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { au } from '../messages-audit.ts';
import { m } from '../messages-marking.ts';
import { sh } from '../messages-sharing.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';

interface Marking {
  enabled: boolean;
  showRating: boolean;
  showMarks: boolean;
  marksMax: number;
}

export default function SettingsScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const query = useQuery({
    queryKey: ['settings', 'marking'],
    queryFn: () => apiJson<Marking>('/api/settings/marking'),
  });
  let body;
  if (query.error instanceof ApiError && query.error.status === 403)
    body = <NoPermissionState title={m.settings.noPermission} />;
  else if (query.error)
    body = (
      <ErrorState
        title={navigator.onLine ? m.settings.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!query.data) body = <LoadingList rows={3} label={m.settings.loading} />;
  else
    body = (
      <div className="flex flex-col gap-5">
        <MarkingForm initial={query.data} />
        <SharingCard />
        {can(me, 'audit.read') ? (
          <Card className="flex max-w-xl flex-col gap-2 p-5">
            <h2 className="font-display text-xl font-semibold">{au.title}</h2>
            <p className="text-sm text-text-muted">{au.openLead}</p>
            <Link
              to="/audit"
              className="w-fit font-semibold text-accent-ink underline underline-offset-4"
            >
              {au.open}
            </Link>
          </Card>
        ) : null}
      </div>
    );
  return (
    <Shell data={data} me={me} active="settings">
      <PageHeader title={m.settings.title}>{m.settings.lead}</PageHeader>
      {body}
    </Shell>
  );
}

function MarkingForm({ initial }: { initial: Marking }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [values, setValues] = useState(initial);
  const [marksMax, setMarksMax] = useState(String(initial.marksMax));
  const [notice, setNotice] = useState<string>();
  const set = (key: 'enabled' | 'showRating' | 'showMarks') => (checked: boolean) =>
    setValues((all) => ({ ...all, [key]: checked }));
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{m.settings.marking}</h2>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      <div>
        <Switch
          label={m.settings.enabled}
          checked={values.enabled}
          onCheckedChange={set('enabled')}
        />
        <p className="text-sm text-text-muted">{m.settings.enabledHint}</p>
      </div>
      {values.enabled ? (
        <>
          <Switch
            label={m.settings.showRating}
            checked={values.showRating}
            onCheckedChange={set('showRating')}
          />
          <Switch
            label={m.settings.showMarks}
            checked={values.showMarks}
            onCheckedChange={set('showMarks')}
          />
          <TextField
            label={m.settings.marksMax}
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            value={marksMax}
            error={action.issues.marksMax}
            onChange={(e) => setMarksMax(e.target.value)}
          />
        </>
      ) : null}
      <Button
        loading={action.busy}
        onClick={() =>
          void action.run(async () => {
            const saved = await apiJson<Marking>('/api/settings/marking', 'PUT', {
              ...values,
              marksMax: Number(marksMax),
            });
            setValues(saved);
            setNotice(m.settings.saved);
            await queryClient.invalidateQueries({ queryKey: ['settings', 'marking'] });
          })
        }
      >
        {m.settings.save}
      </Button>
    </Card>
  );
}

/** Which work students may share (J9.4). */
function SharingCard() {
  const queryClient = useQueryClient();
  const action = useAction();
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['settings', 'sharing'],
    queryFn: () => apiJson<{ reviewedOnly: boolean }>('/api/settings/sharing'),
  });
  let body;
  if (query.error)
    body = (
      <ErrorState
        title={navigator.onLine ? sh.settings.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!query.data) body = <LoadingList rows={1} label={sh.settings.loading} />;
  else {
    const { reviewedOnly } = query.data;
    body = (
      <div>
        <Switch
          label={sh.settings.reviewedOnly}
          checked={reviewedOnly}
          onCheckedChange={(checked) =>
            void action.run(async () => {
              await apiJson('/api/settings/sharing', 'PUT', { reviewedOnly: checked });
              setNotice(m.settings.saved);
              await queryClient.invalidateQueries({ queryKey: ['settings', 'sharing'] });
            })
          }
        />
        <p className="text-sm text-text-muted">{sh.settings.hint}</p>
      </div>
    );
  }
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{sh.settings.title}</h2>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {body}
    </Card>
  );
}
