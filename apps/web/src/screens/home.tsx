import { authClient } from '@praxis/auth/client';
import { Button, Card, LoadingList, PageHeader } from '@praxis/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { FileUp, GraduationCap, ShieldCheck, UserPlus } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { can, type Bootstrap, type Me } from '../api.ts';
import { t } from '../messages.ts';
import { clearAll } from '../offline/store.ts';
import { sessionsQuery } from '../sessions-data.ts';
import { Shell } from '../shell.tsx';

const Today = lazy(() => import('./today.tsx'));

/** The first screen: the principal's dashboard, or the student's day. */
export function HomeScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  async function signOut() {
    await clearAll().catch(() => undefined);
    await authClient.signOut();
    await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
  }
  const go = (to: string) => () => void navigate({ to });
  // Asked for now, while the today chunk loads, not after it.
  useQuery({ ...sessionsQuery('today'), enabled: can(me, 'sessions.read') });
  return (
    <Shell data={data} me={me} active="home">
      <PageHeader eyebrow={data.tenant.shortName} title={t.home.greeting(me.name)}>
        {can(me, 'people.manage') ? t.home.principalLead : t.home.lead}
      </PageHeader>
      <div className="grid gap-4 md:grid-cols-2">
        {can(me, 'people.manage') ? (
          <Card className="flex flex-col gap-3 p-6">
            <h2 className="font-display text-xl font-semibold">{t.home.peopleTitle}</h2>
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
        ) : (
          <Suspense fallback={<LoadingList rows={2} label={t.app.loading} />}>
            <Today me={me} onOpen={go('/sessions')} />
          </Suspense>
        )}
        {can(me, 'academic.manage') ? (
          <Card className="flex flex-col gap-3 p-6">
            <h2 className="font-display text-xl font-semibold">{t.home.academicTitle}</h2>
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
          <h2 className="font-display text-xl font-semibold">{me.name}</h2>
          <p className="text-text-muted">{me.email}</p>
          <div className="mt-auto flex flex-wrap gap-2 pt-4">
            <Button variant="secondary" onClick={go('/security')}>
              <ShieldCheck aria-hidden className="size-4" />
              {t.home.security}
            </Button>
            <Button variant="ghost" onClick={() => void signOut()}>
              {t.home.signOut}
            </Button>
          </div>
        </Card>
      </div>
    </Shell>
  );
}
