import { Ellipsis, X } from 'lucide-react';
import { m } from 'motion/react';
import { useId, useRef, type MouseEvent, type ReactNode } from 'react';
import { Avatar, IconButton } from './basics.tsx';

export interface NavItem {
  key: string;
  label: string;
  icon: ReactNode;
  href: string;
}

/** A phone's tab bar holds five, each wide enough to tap: past that, the fifth is "More". */
const TABS = 5;

const TAB =
  'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-text-muted aria-[current=page]:text-text data-current:text-text';

function TabHighlight() {
  return (
    <m.span
      layoutId="tab-active"
      className="absolute inset-x-2 inset-y-1 rounded-md bg-accent-soft in-data-[direction=pass]:rounded-pill"
      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
    />
  );
}

/**
 * Bottom tabs on a phone, a side rail on a laptop (DESIGN_SYSTEM.md section 9). Primary actions
 * sit in the bottom third. In the glasshouse direction the tab bar floats. On a phone, the first
 * entries are tabs and the rest are under "More" (the order of `nav` is the order of importance).
 */
export function AppShell({
  brand,
  nav,
  active,
  user,
  banner,
  onNavigate,
  moreLabel = 'More',
  account,
  children,
}: {
  brand: { name: string; mark?: ReactNode };
  nav: NavItem[];
  active: string;
  user: { name: string; role: string; picture?: { emoji?: string | null; src?: string | null } };
  banner?: ReactNode;
  onNavigate?: (href: string) => void;
  moreLabel?: string;
  /** The account menu, opened from the person's avatar: their own pages and signing out. */
  account?: { label: string; email: string; links: NavItem[]; footer: ReactNode };
  children: ReactNode;
}) {
  // The platform's own modal dialog: focus held inside, Escape closes it, the page behind inert;
  // and no script added to the first load (Sheet's dialog library is about 20 KB).
  const more = useRef<HTMLDialogElement>(null);
  const moreTitle = useId();
  const menu = useRef<HTMLDialogElement>(null);
  const menuTitle = useId();
  const tabs = nav.length > TABS ? nav.slice(0, TABS - 1) : nav;
  const rest = nav.slice(tabs.length);
  const restActive = rest.some((item) => item.key === active);
  const go = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!onNavigate || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onNavigate(href);
  };
  return (
    <>
      {/* Container queries, not screen width: the shell adapts to the space it is given, so the
          phone preview at /dev/ui shows the phone layout even on a laptop. */}
      <div className="@container min-h-dvh bg-backdrop text-text">
        <div className="flex min-h-dvh">
          <aside className="glass sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-border bg-surface px-4 py-6 @5xl:flex">
            <div className="flex items-center gap-3 px-2">
              {brand.mark}
              <span className="font-display text-lg font-semibold leading-tight">{brand.name}</span>
            </div>
            <nav aria-label="Main" className="mt-8 flex flex-col gap-1">
              {nav.map((item) => (
                <a
                  key={item.key}
                  href={item.href}
                  onClick={(e) => go(e, item.href)}
                  aria-current={item.key === active ? 'page' : undefined}
                  className="relative flex min-h-11 items-center gap-3 rounded-md px-3 font-medium text-text-muted transition-colors hover:text-text aria-[current=page]:text-text"
                >
                  {item.key === active ? (
                    <m.span
                      layoutId="rail-active"
                      className="absolute inset-0 rounded-md bg-accent-soft"
                      transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                    />
                  ) : null}
                  <span className="relative [&>svg]:size-5">{item.icon}</span>
                  <span className="relative">{item.label}</span>
                </a>
              ))}
            </nav>
            <button
              type="button"
              aria-haspopup="dialog"
              disabled={!account}
              onClick={() => menu.current?.showModal()}
              className="mt-auto flex items-center gap-3 rounded-md px-2 py-2 text-left transition-colors enabled:hover:bg-surface-sunken disabled:cursor-default"
            >
              <Avatar name={user.name} {...user.picture} />
              <span className="min-w-0">
                {/* The visible name stays in the button's name; this only says what it opens. */}
                {account ? <span className="sr-only">{account.label}: </span> : null}
                <span className="block truncate font-semibold">{user.name}</span>
                <span className="block text-sm text-text-muted">{user.role}</span>
              </span>
            </button>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <header className="glass sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-surface/90 px-4 py-3 @5xl:hidden">
              {brand.mark}
              <span className="font-display text-base font-semibold leading-tight">
                {brand.name}
              </span>
              {account ? (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => menu.current?.showModal()}
                  className="ml-auto inline-flex size-11 items-center justify-center rounded-full"
                >
                  {/* Named by hidden text, not a label: the initials shown are decoration. */}
                  <span className="sr-only">{account.label}</span>
                  <Avatar name={user.name} {...user.picture} className="size-9" />
                </button>
              ) : (
                <span className="ml-auto">
                  <Avatar name={user.name} {...user.picture} className="size-9" />
                </span>
              )}
              <span aria-hidden className="sheen-line absolute inset-x-0 -bottom-px h-px" />
            </header>
            {banner}
            <main
              id="main"
              className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-5 sm:px-6 @5xl:pb-12 @5xl:pt-10"
            >
              {/* Keyed by the place, so each screen arrives with the same short rise. */}
              <div key={active} className="page-in">
                {children}
              </div>
            </main>
          </div>

          <dialog
            ref={more}
            aria-labelledby={moreTitle}
            // A tap on the backdrop closes it, as a sheet's does (the padding is inside, so a tap
            // on the sheet's own edge does not).
            onClick={(e) => {
              if (e.target === e.currentTarget) e.currentTarget.close();
            }}
            className="glass mx-0 mb-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-y-auto rounded-t-lg border border-border bg-surface-raised p-0 text-text shadow-overlay backdrop:bg-black/40"
          >
            <div className="p-6">
              <div className="mb-4 flex items-center gap-3">
                <h2 id={moreTitle} className="flex-1 font-display text-xl font-semibold">
                  {moreLabel}
                </h2>
                <IconButton label="Close" onClick={() => more.current?.close()}>
                  <X aria-hidden className="size-5" />
                </IconButton>
              </div>
              <nav aria-label={moreLabel} className="flex flex-col gap-1">
                {rest.map((item) => (
                  <a
                    key={item.key}
                    href={item.href}
                    onClick={(e) => {
                      more.current?.close();
                      go(e, item.href);
                    }}
                    aria-current={item.key === active ? 'page' : undefined}
                    className="flex min-h-12 items-center gap-3 rounded-md px-3 font-medium text-text-muted transition-colors hover:bg-surface-sunken hover:text-text aria-[current=page]:bg-accent-soft aria-[current=page]:text-text"
                  >
                    <span className="[&>svg]:size-5">{item.icon}</span>
                    {item.label}
                  </a>
                ))}
              </nav>
            </div>
          </dialog>
          {account ? (
            <dialog
              ref={menu}
              aria-labelledby={menuTitle}
              onClick={(e) => {
                if (e.target === e.currentTarget) e.currentTarget.close();
              }}
              // A sheet from the bottom on a phone; a small panel in the middle on a wider screen.
              className="glass mx-0 mb-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-y-auto rounded-t-lg border border-border bg-surface-raised p-0 text-text shadow-overlay backdrop:bg-black/40 sm:m-auto sm:max-w-sm sm:rounded-lg"
            >
              <div className="p-6">
                <div className="mb-4 flex items-center gap-3">
                  <Avatar name={user.name} {...user.picture} />
                  <div className="min-w-0 flex-1">
                    <h2 id={menuTitle} className="truncate font-display text-lg font-semibold">
                      {user.name}
                    </h2>
                    <p className="truncate text-sm text-text-muted">{user.role}</p>
                    <p className="truncate text-sm text-text-muted">{account.email}</p>
                  </div>
                  <IconButton label="Close" onClick={() => menu.current?.close()}>
                    <X aria-hidden className="size-5" />
                  </IconButton>
                </div>
                <nav aria-label={account.label} className="flex flex-col gap-1">
                  {account.links.map((item) => (
                    <a
                      key={item.key}
                      href={item.href}
                      onClick={(e) => {
                        menu.current?.close();
                        go(e, item.href);
                      }}
                      aria-current={item.key === active ? 'page' : undefined}
                      className="flex min-h-12 items-center gap-3 rounded-md px-3 font-medium text-text-muted transition-colors hover:bg-surface-sunken hover:text-text aria-[current=page]:bg-accent-soft aria-[current=page]:text-text"
                    >
                      <span className="[&>svg]:size-5">{item.icon}</span>
                      {item.label}
                    </a>
                  ))}
                </nav>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  {account.footer}
                </div>
              </div>
            </dialog>
          ) : null}
        </div>
      </div>
      {/* Fixed, in a box of its own outside the layout box: older browsers (Chrome before 117,
          Safari 16) make a container-query box the frame of anything fixed inside it, which left
          the bar at the end of a long page (Kishan, 9 Dec 2026). The wrapper is fixed to the
          screen's width, so its own container query matches the layout's. */}
      <div className="@container fixed inset-x-0 bottom-0 z-30">
        <nav
          aria-label="Main"
          className="glass fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-surface-raised px-2 shadow-[0_-12px_30px_-24px_rgb(0_0_0/0.35)] pb-[max(env(safe-area-inset-bottom),0.5rem)] pt-1.5 @5xl:hidden in-data-[direction=glass]:inset-x-3 in-data-[direction=glass]:bottom-3 in-data-[direction=glass]:rounded-lg in-data-[direction=glass]:border in-data-[direction=glass]:shadow-overlay"
        >
          {tabs.map((item) => (
            <a
              key={item.key}
              href={item.href}
              onClick={(e) => go(e, item.href)}
              aria-current={item.key === active ? 'page' : undefined}
              className={TAB}
            >
              {item.key === active ? <TabHighlight /> : null}
              <span className="relative [&>svg]:size-5.5">{item.icon}</span>
              <span className="relative">{item.label}</span>
            </a>
          ))}
          {rest.length > 0 ? (
            <button
              type="button"
              aria-haspopup="dialog"
              data-current={restActive || undefined}
              onClick={() => more.current?.showModal()}
              className={TAB}
            >
              {restActive ? <TabHighlight /> : null}
              <span className="relative [&>svg]:size-5.5">
                <Ellipsis aria-hidden />
              </span>
              <span className="relative">{moreLabel}</span>
            </button>
          ) : null}
        </nav>
      </div>
    </>
  );
}

export function PageHeader({
  eyebrow,
  title,
  action,
  children,
}: {
  eyebrow?: ReactNode;
  title: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-sm font-semibold uppercase tracking-[0.14em] text-accent-ink">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl in-data-[direction=pass]:text-4xl in-data-[direction=pass]:sm:text-5xl">
          {title}
        </h1>
        {children ? <div className="mt-2 text-text-muted">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}
