// The signed-in frame shared by every screen: navigation shows only what the person may open.
import { AppShell, Button, OfflineBanner, type NavItem } from '@praxis/ui';
import { useNavigate } from '@tanstack/react-router';
import {
  CalendarDays,
  ChefHat,
  GraduationCap,
  Home,
  Palette,
  SwatchBook,
  ShieldCheck,
  UsersRound,
  Lock,
  ClipboardCheck,
  BookOpen,
  NotebookPen,
  QrCode,
  Inbox,
  Settings,
  Megaphone,
  Scale,
  UserRound,
  PartyPopper,
  RefreshCw,
  Warehouse,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiJson, can, type Bootstrap, type Me } from './api.ts';
import { CollegeMark } from './brand.tsx';
import { t } from './messages.ts';
import { onChange } from './offline/store.ts';
import { syncAll, waiting } from './offline/sync.ts';
import { useOnline } from './online.ts';
import { InstallMenuEntry } from './install-prompt.tsx';
import { useNewRelease } from './release.ts';
import { avatarProps, ownPhoto } from './picture.ts';
import { SignOut } from './sign-out.tsx';

const ROLE_NAMES: Record<string, string> = {
  principal: 'Principal',
  professor: 'Professor',
  student: 'Student',
  stores_manager: 'Stores Manager',
  chef: 'Chef',
  super_admin: 'Super-admin',
};

export function Shell({
  data,
  me,
  active,
  children,
}: {
  data: Bootstrap;
  me: Me;
  active: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const online = useOnline();
  useEffect(
    () =>
      void import('./push.ts').then((push) => push.keepPushInStep(me.id)).catch(() => undefined),
    [me.id],
  );
  // The inbox's unread count, kept fresh for a minute; offline it is simply not shown.
  const inbox = useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: () => apiJson<{ unread: number }>('/api/notifications'),
    staleTime: 60_000,
    retry: false,
  });
  const functionsOn = useQuery({
    queryKey: ['functions', 'enabled'],
    queryFn: () => apiJson<{ show: boolean }>('/api/functions'),
    enabled: can(me, 'functions.read'),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const nav: NavItem[] = [
    {
      key: 'home',
      label: can(me, 'records.write') ? t.nav.today : t.nav.dashboard,
      icon: <Home />,
      href: '/',
    },
    ...(can(me, 'records.write')
      ? [{ key: 'records', label: t.nav.myRecords, icon: <NotebookPen />, href: '/records' }]
      : []),
    ...(can(me, 'records.review')
      ? [{ key: 'reviews', label: t.nav.reviews, icon: <ClipboardCheck />, href: '/reviews' }]
      : []),
    ...(can(me, 'attendance.scan')
      ? [{ key: 'attendance', label: t.nav.attendance, icon: <QrCode />, href: '/attendance' }]
      : []),
    ...(can(me, 'sessions.manage')
      ? [{ key: 'sessions', label: t.nav.sessions, icon: <CalendarDays />, href: '/sessions' }]
      : []),
    {
      key: 'inbox',
      label: t.nav.inbox(inbox.data?.unread ?? 0),
      icon: <Inbox />,
      href: '/inbox',
    },
    // After the inbox: on a phone the bar keeps Today, My records, Attendance and Inbox.
    ...(can(me, 'journal.export')
      ? [{ key: 'journal', label: t.nav.journal, icon: <BookOpen />, href: '/journal' }]
      : []),
    ...(can(me, 'people.read')
      ? [{ key: 'people', label: t.nav.people, icon: <UsersRound />, href: '/people' }]
      : []),
    ...(can(me, 'academic.read')
      ? [{ key: 'academic', label: t.nav.academic, icon: <GraduationCap />, href: '/academic' }]
      : []),
    ...(can(me, 'catalogue.read')
      ? [{ key: 'catalogue', label: t.nav.catalogue, icon: <ChefHat />, href: '/catalogue' }]
      : []),
    ...(can(me, 'stores.read')
      ? [{ key: 'stores', label: t.nav.stores, icon: <Warehouse />, href: '/stores' }]
      : []),
    // Only while the college uses Functions: off, it shows nowhere (SPEC section 6).
    ...(functionsOn.data?.show
      ? [{ key: 'functions', label: t.nav.functions, icon: <PartyPopper />, href: '/functions' }]
      : []),
    ...(can(me, 'announcements.publish')
      ? [
          {
            key: 'announcements',
            label: t.nav.announcements,
            icon: <Megaphone />,
            href: '/announcements',
          },
        ]
      : []),
    ...(can(me, 'rights.manage')
      ? [{ key: 'rights', label: t.nav.rights, icon: <Scale />, href: '/rights' }]
      : []),
    ...(can(me, 'settings.manage')
      ? [{ key: 'settings', label: t.nav.settings, icon: <Settings />, href: '/settings' }]
      : []),
    { key: 'privacy', label: t.nav.privacy, icon: <Lock />, href: '/privacy' },
    { key: 'security', label: t.nav.security, icon: <ShieldCheck />, href: '/security' },
    ...(data.designPreview
      ? [{ key: 'design', label: t.nav.design, icon: <Palette />, href: '/dev/ui' }]
      : []),
  ];
  return (
    <AppShell
      // The mark is made from the name shown beside it, as on the sign-in page.
      brand={{ name: data.tenant.appName, mark: <CollegeMark name={data.tenant.appName} /> }}
      nav={nav}
      active={active}
      user={{
        name: me.name,
        role: me.roles.map((r) => ROLE_NAMES[r] ?? r).join(', '),
        picture: avatarProps(me.picture, ownPhoto),
      }}
      banner={
        <>
          <UpdateBanner />
          <SyncBanner online={online} />
        </>
      }
      onNavigate={(href) => void navigate({ to: href })}
      moreLabel={t.nav.more}
      account={{
        label: t.nav.account,
        email: me.email,
        links: [
          { key: 'profile', label: t.nav.profile, icon: <UserRound />, href: '/profile' },
          { key: 'security', label: t.nav.security, icon: <ShieldCheck />, href: '/security' },
          { key: 'privacy', label: t.nav.privacy, icon: <Lock />, href: '/privacy' },
          { key: 'appearance', label: t.nav.appearance, icon: <SwatchBook />, href: '/appearance' },
        ],
        footer: (
          <>
            <InstallMenuEntry />
            <SignOut />
          </>
        ),
      }}
    >
      {children}
    </AppShell>
  );
}

/** A newer release is on the server (audit A85): one tap reloads into it. */
function UpdateBanner() {
  if (!useNewRelease()) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-3 bg-accent-soft px-4 py-2 text-sm font-medium text-accent-ink"
    >
      <RefreshCw aria-hidden className="size-4 shrink-0" />
      <span className="flex-1">{t.app.newRelease}</span>
      <Button size="sm" onClick={() => location.reload()}>
        {t.app.update}
      </Button>
    </div>
  );
}

/**
 * Offline, and how many changes and photos wait on this device (J5.7). Sends them while someone
 * is signed in: on opening a screen and when the network is back.
 */
function SyncBanner({ online }: { online: boolean }) {
  const navigate = useNavigate();
  const [count, setCount] = useState<Awaited<ReturnType<typeof waiting>>>({
    changes: 0,
    photos: 0,
    notSent: 0,
    removed: [],
  });
  useEffect(() => {
    const update = () =>
      void waiting()
        .then(setCount)
        .catch(() => undefined);
    update();
    const send = () => void syncAll().catch(() => undefined);
    send();
    window.addEventListener('online', send);
    // What counts differs online and offline (waiting): asked again when that changes.
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    const stop = onChange(update);
    return () => {
      stop();
      window.removeEventListener('online', send);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  const parts = t.app.waiting(count.changes, count.photos);
  // A submit the server turned down stays in sight until the sheet is opened (audit A20).
  const notSent = count.notSent > 0 ? t.app.notSent(count.notSent) : '';
  // Changes to a sheet a professor took off: the sheet is gone, so the way to them is here (A8).
  const [removed] = count.removed;
  const removedNote = removed ? (
    <div
      role="status"
      className="flex items-center gap-3 bg-warning-soft px-4 py-2 text-sm font-medium text-warning"
    >
      <span className="flex-1">{t.app.removed(count.removed.length)}</span>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => void navigate({ to: `/records/${removed}` })}
      >
        {t.app.openRemoved}
      </Button>
    </div>
  ) : null;
  let banner = null;
  if (!online)
    banner = (
      <OfflineBanner
        message={notSent ? `${t.app.offline} ${notSent}` : t.app.offline}
        waiting={parts || undefined}
      />
    );
  else if (parts) banner = <OfflineBanner message={t.app.sending} waiting={parts} />;
  else if (notSent) banner = <OfflineBanner message={notSent} />;
  return removedNote || banner ? (
    <>
      {removedNote}
      {banner}
    </>
  ) : null;
}
