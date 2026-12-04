// The five screen states (DESIGN_SYSTEM.md section 5). Every screen uses these, never its own.
import { CloudOff, Lock, RefreshCcw, Soup, TriangleAlert, Upload } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, cn, Skeleton } from './basics.tsx';

function StatePanel({
  icon,
  title,
  children,
  action,
  tone = 'neutral',
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  tone?: 'neutral' | 'danger';
}) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-3 px-6 py-12 text-center">
      <span
        aria-hidden
        className={cn(
          'mb-1 inline-flex size-16 items-center justify-center rounded-full',
          tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent-ink',
        )}
      >
        {icon}
      </span>
      <h2 className="font-display text-xl font-semibold text-text">{title}</h2>
      {children ? <div className="text-text-muted">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** Skeletons shaped like the content. Never a spinner on a blank page. */
export function LoadingList({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex items-center gap-4 rounded-lg border border-border bg-surface-raised p-4"
        >
          <Skeleton className="size-14 rounded-md" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <StatePanel icon={<Soup className="size-8" />} title={title} action={action}>
      {children}
    </StatePanel>
  );
}

export function ErrorState({
  title,
  children,
  requestId,
  onRetry,
  retryLabel = 'Try again',
}: {
  title: string;
  children?: ReactNode;
  requestId?: string | undefined;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <StatePanel
      tone="danger"
      icon={<TriangleAlert className="size-8" />}
      title={title}
      action={
        onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            <RefreshCcw aria-hidden className="size-4" />
            {retryLabel}
          </Button>
        ) : null
      }
    >
      {children}
      {requestId ? <p className="mt-2 font-mono text-xs">Reference: {requestId}</p> : null}
    </StatePanel>
  );
}

export function NoPermissionState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <StatePanel icon={<Lock className="size-8" />} title={title}>
      {children}
    </StatePanel>
  );
}

/** The banner at the top while offline, with what is waiting to sync. */
export function OfflineBanner({
  message,
  waiting,
}: {
  message: string;
  waiting?: string | undefined;
}) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 bg-warning-soft px-4 py-2.5 text-sm font-medium text-warning"
    >
      <CloudOff aria-hidden className="size-4 shrink-0" />
      <span className="flex-1">{message}</span>
      {waiting ? <span className="tabular font-semibold">{waiting}</span> : null}
    </div>
  );
}

/** Says honestly where work is: on the server, on this phone, or waiting (DESIGN_SYSTEM.md principle 4). */
export function SyncChip({
  state,
  label,
}: {
  state: 'saved' | 'local' | 'waiting';
  label: string;
}) {
  const tone = {
    saved: 'bg-success-soft text-success',
    local: 'bg-accent-soft text-accent-ink',
    waiting: 'bg-warning-soft text-warning',
  }[state];
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-semibold',
        tone,
      )}
    >
      {state === 'waiting' ? (
        <Upload aria-hidden className="size-3.5" />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
      )}
      {label}
    </span>
  );
}
