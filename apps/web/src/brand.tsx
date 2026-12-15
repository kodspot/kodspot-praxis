import { cn, Heading, OfflineBanner } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { bootstrapQuery } from './api.ts';
import { t } from './messages.ts';
import { useOnline } from './online.ts';
import { InstallCard } from './install-prompt.tsx';

/**
 * The college's mark. A monogram until the college's own logo is uploaded; the logo is tenant
 * data, so replacing it needs no code change.
 */
export function CollegeMark({ name, className }: { name: string; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w) && !['of', 'and', 'the'].includes(w.toLowerCase()))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  const boot = useQuery(bootstrapQuery).data;
  // The college's own logo, once the principal adds one (ADR-0030), on a white tile.
  if (boot?.tenant.logoId)
    return (
      <span
        aria-hidden
        className={cn(
          'relative inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-white p-0.5 shadow-raised ring-1 ring-border',
          className,
        )}
      >
        <img
          src={`/api/brand/logo?v=${boot.tenant.logoId}`}
          alt=""
          className="size-full object-contain"
        />
      </span>
    );
  // A demo college's mark says so, until the college's own logo (Kishan, 14 Dec 2026).
  const demo = boot?.demo ?? false;
  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-accent font-display text-base font-bold tracking-tight text-on-accent shadow-raised',
        className,
      )}
    >
      {initials || 'P'}
      {demo ? (
        <span className="absolute inset-x-0 bottom-0 bg-on-accent py-px text-center font-sans text-[0.5rem] font-semibold uppercase leading-none tracking-wide text-accent">
          {t.app.demoMark}
        </span>
      ) : null}
    </span>
  );
}

/** The quiet page for sign-in and the forced first steps: the college leads, KodSpot in the footer. */
/** The title of a screen in AuthLayout: the page's one h1, at the size of a card title. */
export function AuthTitle({ children }: { children: React.ReactNode }) {
  return (
    <Heading level={1} className="text-2xl sm:text-2xl">
      {children}
    </Heading>
  );
}

export function AuthLayout({ college, children }: { college: string; children: React.ReactNode }) {
  const online = useOnline();
  return (
    <div className="flex min-h-dvh flex-col bg-backdrop">
      {online ? null : <OfflineBanner message={t.app.offlineAction} />}
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-10">
        <div className="mb-8 flex items-center gap-3">
          <CollegeMark name={college} className="size-12 text-lg" />
          <span className="font-display text-xl font-semibold leading-tight">{college}</span>
        </div>
        <div className="glass rounded-lg border border-border bg-surface-raised p-6 shadow-raised sm:p-8">
          {children}
        </div>
        <InstallCard place="sign-in" app={college} className="mt-4" />
      </main>
      <footer className="pb-6 text-center text-xs text-text-muted">Powered by KodSpot</footer>
    </div>
  );
}
