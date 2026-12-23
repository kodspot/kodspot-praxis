// The principal's switch for Functions (Phase 23a). Everything else of the module is set up inside
// Functions, so Settings keeps only what is the whole college's.
import { Card, ErrorState, LoadingList, Switch } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Problem, useAction } from '../action.tsx';
import { apiJson } from '../api.ts';
import { fn } from '../messages-functions.ts';
import { t } from '../messages.ts';

const c = fn.card;

export function FunctionsCard() {
  const queryClient = useQueryClient();
  const action = useAction();
  const setting = useQuery({
    queryKey: ['settings', 'functions'],
    queryFn: () => apiJson<{ enabled: boolean }>('/api/settings/functions'),
  });
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-xl font-semibold">{c.title}</h2>
      <p className="text-sm text-text-muted">{c.lead}</p>
      <Problem>{action.error}</Problem>
      {setting.error ? (
        <ErrorState
          title={navigator.onLine ? c.unreachable : t.app.offlineAction}
          onRetry={() => void setting.refetch()}
          retryLabel={t.app.retry}
        />
      ) : !setting.data ? (
        <LoadingList rows={1} label={c.loading} />
      ) : (
        <div>
          <Switch
            label={c.enabled}
            checked={setting.data.enabled}
            onCheckedChange={(enabled) =>
              void action.run(async () => {
                await apiJson('/api/settings/functions', 'PUT', { enabled });
                await Promise.all([
                  queryClient.invalidateQueries({ queryKey: ['settings', 'functions'] }),
                  queryClient.invalidateQueries({ queryKey: ['functions'] }),
                ]);
              })
            }
          />
          <p className="text-sm text-text-muted">{c.enabledHint}</p>
        </div>
      )}
    </Card>
  );
}
