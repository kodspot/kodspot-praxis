// A list with its five states (DESIGN_SYSTEM.md): no permission, loading, error or offline, empty,
// and no match for a search.
import { EmptyState, ErrorState, LoadingList, NoPermissionState } from '@praxis/ui';
import type { ReactNode } from 'react';
import { ApiError } from './api.ts';
import { t } from './messages.ts';

export function ListStates<T>({
  query,
  labels,
  searching = false,
  empty,
  children,
}: {
  query: { isPending: boolean; error: unknown; data: T[] | undefined; refetch: () => unknown };
  labels: { noPermission: string; loading: string; unreachable: string; noMatch?: string };
  searching?: boolean;
  empty: ReactNode;
  children: (rows: T[]) => ReactNode;
}) {
  if (query.error instanceof ApiError && query.error.status === 403)
    return <NoPermissionState title={labels.noPermission} />;
  if (query.isPending) return <LoadingList rows={4} label={labels.loading} />;
  if (query.error || !query.data)
    return (
      <ErrorState
        title={navigator.onLine ? labels.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  if (query.data.length === 0)
    return searching && labels.noMatch ? <EmptyState title={labels.noMatch} /> : empty;
  return children(query.data);
}
