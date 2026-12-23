import { ErrorState, LoadingList } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  useRouterState,
} from '@tanstack/react-router';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { ApiError, bootstrapQuery, type Bootstrap, type Me } from './api.ts';
import { t } from './messages.ts';
import { rememberCollegeLook } from './themes.ts';
import { ChangePasswordScreen, SignInScreen, StepUpScreen } from './screens/auth.tsx';
import { HomeScreen } from './screens/home.tsx';

// The design preview is a separate chunk, so it never weighs on the real app's first load.
const DevUi = lazy(() => import('./dev-ui/dev-ui.tsx'));
const SecurityScreen = lazy(() =>
  import('./screens/security.tsx').then((m) => ({ default: m.SecurityScreen })),
);
// Phase 1 screens: separate chunks, loaded when first opened.
const PeopleScreen = lazy(() => import('./screens/people.tsx'));
const ImportScreen = lazy(() => import('./screens/import.tsx'));
const PhoneRequestsScreen = lazy(() => import('./screens/phone-requests.tsx'));
const AcademicScreen = lazy(() => import('./screens/academic.tsx'));
const CatalogueScreen = lazy(() => import('./screens/catalogue.tsx'));
const StoresScreen = lazy(() => import('./screens/stores.tsx'));
const FunctionsScreen = lazy(() => import('./screens/functions.tsx'));
const SessionsScreen = lazy(() => import('./screens/sessions.tsx'));
const PlannerScreen = lazy(() => import('./screens/planner.tsx'));
const LiveScreen = lazy(() => import('./screens/live.tsx'));
const LabScreen = lazy(() => import('./screens/attendance-screen.tsx'));
const LabDevice = lazy(() => import('./screens/lab-device.tsx'));
const RecordScreen = lazy(() => import('./screens/record.tsx'));
const PrivacyScreen = lazy(() => import('./screens/privacy.tsx'));
// Profiles (Kishan, 9 Dec 2026).
const ProfileScreen = lazy(() => import('./screens/profile.tsx'));
const ProfileGate = lazy(() =>
  import('./screens/profile.tsx').then((m) => ({ default: m.ProfileGate })),
);
const AgeGate = lazy(() => import('./screens/profile.tsx').then((m) => ({ default: m.AgeGate })));
const NoticeScreen = lazy(() =>
  import('./screens/privacy.tsx').then((m) => ({ default: m.NoticeScreen })),
);
const WelcomeScreen = lazy(() => import('./screens/welcome.tsx'));
const ForgotScreen = lazy(() =>
  import('./screens/reset.tsx').then((m) => ({ default: m.ForgotScreen })),
);
const ResetScreen = lazy(() =>
  import('./screens/reset.tsx').then((m) => ({ default: m.ResetScreen })),
);
// Phase 6: review and marking, the inbox, the principal's settings.
const ReviewsScreen = lazy(() => import('./screens/reviews.tsx'));
const InboxScreen = lazy(() => import('./screens/inbox.tsx'));
const SettingsScreen = lazy(() => import('./screens/settings.tsx'));
const AuditScreen = lazy(() => import('./screens/audit.tsx'));
// Phase 7: the printed journal.
const JournalScreen = lazy(() => import('./screens/journal.tsx'));
const MyRecordsScreen = lazy(() => import('./screens/my-records.tsx'));
const AppearanceScreen = lazy(() => import('./screens/appearance.tsx'));
// Phase 8: attendance.
const AttendanceScreen = lazy(() => import('./screens/attendance.tsx'));
const AttendanceWindowScreen = lazy(() => import('./screens/attendance-window.tsx'));
// Phase 9: announcements.
const AnnouncementsScreen = lazy(() => import('./screens/announcements.tsx'));
const RightsScreen = lazy(() => import('./screens/rights.tsx'));
// Phase 10: sharing a dish.
const ShareScreen = lazy(() => import('./screens/share.tsx'));

function FullPage({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center bg-backdrop px-5">
      {children}
    </div>
  );
}

function Lazy({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <FullPage>
          <LoadingList rows={2} label={t.app.loading} />
        </FullPage>
      }
    >
      {children}
    </Suspense>
  );
}

/**
 * Decides what a person may see: signed out goes to sign-in; a pending forced step (new password,
 * MFA set-up, passkey re-check) shows before anything else (SECURITY.md section 2).
 */
/**
 * The id in an address such as /records/<id>: only a real id goes into an API path (ASVS V1.2.2).
 * Anything else becomes an id that names nothing, so the screen says "not found".
 */
function idIn(path: string): string | undefined {
  const segment = path.split('/')[2];
  if (segment === undefined || segment === '') return undefined;
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(segment)
    ? segment
    : '00000000-0000-7000-8000-000000000000';
}

function Gate({ data, path }: { data: Bootstrap; path: string }) {
  const college = data.tenant.appName;
  const me: Me | null = data.user;
  if (path.startsWith('/dev/ui') && data.designPreview) {
    return (
      <Suspense
        fallback={
          <FullPage>
            <LoadingList label={t.app.loading} />
          </FullPage>
        }
      >
        <DevUi college={data.tenant} />
      </Suspense>
    );
  }
  // A lab's screen works signed out: the device has its own token, no staff account (Phase 15g).
  if (path.startsWith('/lab-screen'))
    return (
      <Lazy>
        <LabDevice />
      </Lazy>
    );
  // The invite link works signed out: it is how a new person sets their first password.
  if (path.startsWith('/welcome'))
    return (
      <Lazy>
        <WelcomeScreen college={college} />
      </Lazy>
    );
  // So is a forgotten password (J1.10).
  if (path.startsWith('/forgot'))
    return (
      <Lazy>
        <ForgotScreen college={college} />
      </Lazy>
    );
  if (path.startsWith('/reset'))
    return (
      <Lazy>
        <ResetScreen college={college} />
      </Lazy>
    );
  if (!me) return <SignInScreen college={college} />;
  // Same order as the API's gates (routes.ts): the factor check first.
  if (me.mfaStepUpRequired) return <StepUpScreen college={college} />;
  if (me.mustChangePassword) return <ChangePasswordScreen college={college} />;
  if (me.mfaEnrolmentRequired)
    return (
      <Lazy>
        <SecurityScreen college={college} me={me} forced />
      </Lazy>
    );
  if (me.noticeRequired)
    return (
      <Lazy>
        <NoticeScreen college={college} />
      </Lazy>
    );
  // Then what the college requires of the profile, once (the API keeps its own checks). Privacy
  // and rights stay open: a person who cannot give something can still ask or complain.
  if ((me.profileMissing ?? []).length > 0 && !path.startsWith('/privacy') && path !== '/rights')
    return (
      <Lazy>
        <ProfileGate college={college} />
      </Lazy>
    );
  if (me.ageRequired && !path.startsWith('/privacy') && path !== '/rights')
    return (
      <Lazy>
        <AgeGate college={college} />
      </Lazy>
    );
  if (path.startsWith('/security'))
    return (
      <Lazy>
        <SecurityScreen college={college} me={me} data={data} />
      </Lazy>
    );
  const screen =
    path === '/people/import' ? (
      <ImportScreen data={data} me={me} />
    ) : path.startsWith('/people') ? (
      <PeopleScreen data={data} me={me} />
    ) : path.startsWith('/academic') ? (
      <AcademicScreen data={data} me={me} />
    ) : path.startsWith('/catalogue') ? (
      <CatalogueScreen data={data} me={me} />
    ) : path === '/stores' ? (
      <StoresScreen data={data} me={me} />
    ) : path.startsWith('/functions') ? (
      <FunctionsScreen key={path} data={data} me={me} id={path.split('/')[2]} />
    ) : path === '/sessions/new' ? (
      <PlannerScreen key={path} data={data} me={me} mode="new" />
    ) : path.startsWith('/sessions/') && path.endsWith('/plan') ? (
      <PlannerScreen key={path} data={data} me={me} mode="edit" id={idIn(path) ?? ''} />
    ) : path.startsWith('/sessions/') && path.endsWith('/screen') ? (
      <LabScreen key={path} sessionId={idIn(path) ?? ''} />
    ) : path.startsWith('/sessions/') && path.endsWith('/live') ? (
      <LiveScreen key={path} data={data} me={me} id={idIn(path) ?? ''} />
    ) : path.startsWith('/sessions/') && path.endsWith('/copy') ? (
      <PlannerScreen key={path} data={data} me={me} mode="copy" id={idIn(path) ?? ''} />
    ) : path.startsWith('/sessions/') && path.endsWith('/attendance') ? (
      <AttendanceWindowScreen key={path} data={data} me={me} sessionId={idIn(path) ?? ''} />
    ) : path.startsWith('/scan/') ? (
      // A lab's printed poster, opened by the phone's own camera (ADR-0027).
      <AttendanceScreen key={path} data={data} me={me} poster={path.split('/')[2] ?? ''} />
    ) : path.startsWith('/phone-requests') ? (
      <PhoneRequestsScreen data={data} me={me} />
    ) : path.startsWith('/attendance') ? (
      <AttendanceScreen data={data} me={me} />
    ) : path.startsWith('/sessions') ? (
      <SessionsScreen data={data} me={me} />
    ) : path.startsWith('/records/') && path.endsWith('/share') ? (
      <ShareScreen key={path} data={data} me={me} id={idIn(path) ?? ''} />
    ) : path.startsWith('/records/') ? (
      <RecordScreen key={path} data={data} me={me} id={idIn(path) ?? ''} />
    ) : path === '/records' ? (
      <MyRecordsScreen data={data} me={me} />
    ) : path.startsWith('/reviews') ? (
      <ReviewsScreen key={path} data={data} me={me} id={idIn(path)} />
    ) : path === '/audit' ? (
      <AuditScreen data={data} me={me} />
    ) : path === '/rights' ? (
      <RightsScreen data={data} me={me} />
    ) : path.startsWith('/announcements') ? (
      <AnnouncementsScreen key={path} data={data} me={me} id={idIn(path)} />
    ) : path.startsWith('/inbox') ? (
      <InboxScreen data={data} me={me} />
    ) : path.startsWith('/settings') ? (
      <SettingsScreen data={data} me={me} />
    ) : path.startsWith('/journal') ? (
      <JournalScreen data={data} me={me} />
    ) : path.startsWith('/privacy') ? (
      <PrivacyScreen data={data} me={me} />
    ) : path === '/appearance' ? (
      <AppearanceScreen data={data} me={me} />
    ) : path === '/profile' ? (
      <ProfileScreen data={data} me={me} />
    ) : null;
  return screen ? <Lazy>{screen}</Lazy> : <HomeScreen data={data} me={me} />;
}

function Root() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { data, error, refetch, isPending } = useQuery(bootstrapQuery);
  // The college's default look, for whoever has not chosen one (Phase 15h).
  useEffect(() => rememberCollegeLook(data?.defaultTheme), [data?.defaultTheme]);
  if (isPending) {
    return (
      <FullPage>
        <LoadingList rows={2} label={t.app.loading} />
      </FullPage>
    );
  }
  if (error || !data) {
    const unknown = error instanceof ApiError && error.status === 404;
    return (
      <FullPage>
        <ErrorState
          title={
            unknown ? t.app.unknownHost : navigator.onLine ? t.app.unreachable : t.app.offlineStart
          }
          requestId={error instanceof ApiError ? error.requestId : undefined}
          {...(unknown ? {} : { onRetry: () => void refetch(), retryLabel: t.app.retry })}
        />
      </FullPage>
    );
  }
  return (
    <>
      <Gate data={data} path={path} />
      <Outlet />
    </>
  );
}

const rootRoute = createRootRoute({ component: Root });
// Screens are chosen by Gate from the session's state; these routes give each one an address.
const routeTree = rootRoute.addChildren(
  [
    '/',
    '/security',
    '/dev/ui',
    '/people',
    '/people/import',
    '/catalogue',
    '/stores',
    '/functions',
    '/functions/$id',
    '/sessions',
    '/records',
    '/records/$id',
    '/records/$id/share',
    '/academic',
    '/privacy',
    '/appearance',
    '/reviews',
    '/reviews/$id',
    '/inbox',
    '/settings',
    '/journal',
    '/attendance',
    '/scan/$code',
    '/sessions/$id/attendance',
    '/sessions/new',
    '/sessions/$id/plan',
    '/sessions/$id/copy',
    '/sessions/$id/live',
    '/sessions/$id/screen',
    '/lab-screen',
    '/announcements',
    '/rights',
    '/audit',
    '/announcements/$id',
    '/welcome',
    '/forgot',
    '/reset',
  ].map((path) => createRoute({ getParentRoute: () => rootRoute, path })),
);

export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
