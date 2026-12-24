import { Button, Card, LoadingList, PageHeader } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  FileUp,
  GraduationCap,
  ShieldCheck,
  UserPlus,
  UserRound,
  Users,
  PartyPopper,
  Warehouse,
} from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { dateLabel } from '../dates.ts';
import { fn } from '../messages-functions.ts';
import { t } from '../messages.ts';
import { sessionsQuery } from '../sessions-data.ts';
import { Shell } from '../shell.tsx';
import { SignOut } from '../sign-out.tsx';
import { InstallCard } from '../install-prompt.tsx';

// The principal's dashboard: its own chunk, after the home screen.
const GuideSection = lazy(() => import('./guide.tsx').then((m) => ({ default: m.Guide })));
const LatestPhotosSection = lazy(() =>
  import('./latest-photos.tsx').then((m) => ({ default: m.LatestPhotos })),
);
const DashboardSection = lazy(() =>
  import('./dashboard.tsx').then((m) => ({ default: m.DashboardSection })),
);

const Today = lazy(() => import('./today.tsx'));

/** The first screen: the principal's dashboard, or the student's day. */
export function HomeScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const navigate = useNavigate();
  const go = (to: string) => () => void navigate({ to });
  // Asked for now, while the today chunk loads, not after it.
  useQuery({ ...sessionsQuery('today'), enabled: can(me, 'sessions.read') });
  return (
    <Shell data={data} me={me} active="home">
      <PageHeader
        eyebrow={`${data.tenant.shortName} · ${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}`}
        title={t.home.greeting(me.name)}
      >
        {can(me, 'people.manage')
          ? t.home.principalLead
          : can(me, 'records.write')
            ? t.home.lead
            : can(me, 'sessions.manage')
              ? t.home.professorLead
              : // A chef or a stores manager has no batches and reviews nothing.
                t.home.staffLead}
      </PageHeader>
      <InstallCard place="app" app={data.tenant.appName} className="mb-4" />
      {/* Setting up, step by step (Kishan, 15 Dec 2026); its own chunk, as staff need it. */}
      {can(me, 'sessions.manage') ? (
        <Suspense fallback={null}>
          <GuideSection me={me} />
        </Suspense>
      ) : null}
      {can(me, 'reports.read') ? (
        <Suspense fallback={<LoadingList rows={3} label={t.app.loading} />}>
          <DashboardSection me={me} />
        </Suspense>
      ) : can(me, 'sessions.manage') ? (
        // A professor: the photos of their batches (the principal's are under the figures).
        <Suspense fallback={null}>
          <LatestPhotosSection />
        </Suspense>
      ) : null}
      <div className="stagger grid grid-cols-1 gap-4 md:grid-cols-2">
        {can(me, 'people.manage') ? (
          <Card className="flex flex-col gap-3 p-6">
            <CardTitle icon={<Users aria-hidden />}>{t.home.peopleTitle}</CardTitle>
            <p className="text-text-muted">{t.home.peopleLead}</p>
            <div className="mt-auto flex flex-wrap gap-2 pt-2">
              <Button onClick={go('/people')}>
                <UserPlus aria-hidden className="size-4" />
                {t.home.addPeople}
              </Button>
              <Button variant="secondary" onClick={go('/people/import')}>
                <FileUp aria-hidden className="size-4" />
                {t.home.importList}
              </Button>
            </div>
          </Card>
        ) : can(me, 'sessions.read') ? (
          <Suspense fallback={<LoadingList rows={2} label={t.app.loading} />}>
            <Today me={me} onOpen={go('/sessions')} />
          </Suspense>
        ) : null}
        {can(me, 'stores.read') ? <StoresTile onOpen={go('/stores')} /> : null}
        {can(me, 'functions.read') ? (
          <FunctionsTile permits={can(me, 'functions.permit')} onOpen={go('/functions')} />
        ) : null}
        {can(me, 'academic.manage') ? (
          <Card className="flex flex-col gap-3 p-6">
            <CardTitle icon={<GraduationCap aria-hidden />}>{t.home.academicTitle}</CardTitle>
            <p className="text-text-muted">{t.home.academicLead}</p>
            <div className="mt-auto pt-2">
              <Button variant="secondary" onClick={go('/academic')}>
                <GraduationCap aria-hidden className="size-4" />
                {t.home.openAcademic}
              </Button>
            </div>
          </Card>
        ) : null}
        <Card className="flex flex-col gap-3 p-6">
          <CardTitle icon={<UserRound aria-hidden />}>{me.name}</CardTitle>
          <p className="text-text-muted wrap-anywhere">{me.email}</p>
          <div className="mt-auto flex flex-wrap gap-2 pt-4">
            <Button variant="secondary" onClick={go('/security')}>
              <ShieldCheck aria-hidden className="size-4" />
              {t.home.security}
            </Button>
            <SignOut />
          </div>
        </Card>
      </div>
    </Shell>
  );
}

/** A card's heading with its icon on a warm tile. */
function CardTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-3 font-display text-xl font-semibold">
      <span className="grid size-10 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-ink [&>svg]:size-5">
        {icon}
      </span>
      <span className="min-w-0 truncate">{children}</span>
    </h2>
  );
}

/**
 * Functions at a glance (Phase 23b): the next one this person plans or is on, and for the
 * principal how many wait for permission. Shown only to those Functions concerns.
 */
function FunctionsTile({ permits, onOpen }: { permits: boolean; onOpen: () => void }) {
  const list = useQuery({
    queryKey: ['functions', 'list', 'coming'],
    queryFn: () =>
      apiJson<{
        show: boolean;
        functions: { nature: string; heldOn: string | null; status: string }[];
      }>('/api/functions?when=coming'),
  });
  if (!list.data?.show) return null;
  const waiting = list.data.functions.filter((f) => f.status === 'awaiting').length;
  const next = list.data.functions.find(
    (f) => f.heldOn && f.status !== 'cancelled' && f.status !== 'refused',
  );
  return (
    <Card className="flex flex-col gap-3 p-6">
      <CardTitle icon={<PartyPopper aria-hidden />}>{fn.list.homeTitle}</CardTitle>
      <p className="text-text-muted">
        {permits && waiting > 0
          ? fn.list.homeWaiting(waiting)
          : next?.heldOn
            ? fn.list.homeNext(next.nature, dateLabel(next.heldOn))
            : fn.list.homeNone}
      </p>
      <div className="mt-auto pt-2">
        <Button variant="secondary" onClick={onOpen}>
          {fn.list.homeOpen}
        </Button>
      </div>
    </Card>
  );
}

/**
 * The stores at a glance (Phase 21e): for whoever keeps or sees them, how many ingredients are
 * below their minimum in the store they keep. Shown only when the stores are on.
 */
function StoresTile({ onOpen }: { onOpen: () => void }) {
  const stores = useQuery({
    queryKey: ['stores'],
    queryFn: () =>
      apiJson<{ enabled: boolean; stores: { id: string; mine: boolean; isDefault: boolean }[] }>(
        '/api/stores',
      ),
  });
  const store =
    stores.data?.stores.find((x) => x.mine && !x.isDefault) ??
    stores.data?.stores.find((x) => x.mine) ??
    stores.data?.stores[0];
  const stock = useQuery({
    queryKey: ['stores', store?.id, 'stock'],
    queryFn: () => apiJson<{ items: { low: boolean }[] }>(`/api/stores/${store?.id}/stock`),
    enabled: !!store && !!stores.data?.enabled,
  });
  if (!stores.data?.enabled) return null;
  const low = stock.data?.items.filter((i) => i.low).length ?? 0;
  return (
    <Card className="flex flex-col gap-3 p-6">
      <CardTitle icon={<Warehouse aria-hidden />}>{t.home.storesTitle}</CardTitle>
      <p className="text-text-muted">{stock.data ? t.home.storesLow(low) : t.home.storesLead}</p>
      <div className="mt-auto pt-2">
        <Button variant="secondary" onClick={onOpen}>
          <Warehouse aria-hidden className="size-4" />
          {t.home.openStores}
        </Button>
      </div>
    </Card>
  );
}
