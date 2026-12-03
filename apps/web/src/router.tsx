import { ErrorState, LoadingList, OfflineBanner } from '@praxis/ui';
import { useQuery } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  useRouterState,
} from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { ApiError, bootstrapQuery, type Bootstrap, type Me } from './api.ts';
import { t } from './messages.ts';
import { ChangePasswordScreen, SignInScreen, StepUpScreen } from './screens/auth.tsx';
import { HomeScreen } from './screens/home.tsx';

// The design preview is a separate chunk, so it never weighs on the real app's first load.
const DevUi = lazy(() => import('./dev-ui/dev-ui.tsx'));
const SecurityScreen = lazy(() =>
  import('./screens/security.tsx').then((m) => ({ default: m.SecurityScreen })),
);

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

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
function Gate({ data, path }: { data: Bootstrap; path: string }) {
  const online = useOnline();
  const offline = online ? null : <OfflineBanner message={t.app.offline} />;
  const college = data.tenant.appName;
  const me: Me | null = data.user;
  if (path.startsWith('/dev/ui') && data.devTools) {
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
  if (!me) return <SignInScreen college={college} />;
  if (me.mustChangePassword) return <ChangePasswordScreen college={college} />;
  if (me.mfaEnrolmentRequired)
    return (
      <Lazy>
        <SecurityScreen college={college} me={me} forced />
      </Lazy>
    );
  if (me.mfaStepUpRequired) return <StepUpScreen college={college} />;
  if (path.startsWith('/security'))
    return (
      <Lazy>
        <SecurityScreen college={college} me={me} />
      </Lazy>
    );
  return <HomeScreen tenant={data.tenant} me={me} offline={offline} />;
}

function Root() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { data, error, refetch, isPending } = useQuery(bootstrapQuery);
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
  ['/', '/security', '/dev/ui'].map((path) =>
    createRoute({ getParentRoute: () => rootRoute, path }),
  ),
);

export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
