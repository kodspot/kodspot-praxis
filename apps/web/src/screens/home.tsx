import { authClient } from '@praxis/auth/client';
import { AppShell, Button, Card, EmptyState, PageHeader } from '@praxis/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { BookOpenText, Home, Palette, ShieldCheck } from 'lucide-react';
import type { Bootstrap, Me } from '../api.ts';
import { CollegeMark } from '../brand.tsx';
import { t } from '../messages.ts';

const ROLE_NAMES: Record<string, string> = {
  principal: 'Principal',
  professor: 'Professor',
  student: 'Student',
  super_admin: 'Super-admin',
};

export function HomeScreen({
  tenant,
  me,
  offline,
}: {
  tenant: Bootstrap['tenant'];
  me: Me;
  offline?: React.ReactNode;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  async function signOut() {
    await authClient.signOut();
    await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
  }
  return (
    <AppShell
      brand={{ name: tenant.appName, mark: <CollegeMark name={tenant.name} /> }}
      nav={[
        { key: 'home', label: 'Today', icon: <Home />, href: '/' },
        { key: 'journal', label: 'Journal', icon: <BookOpenText />, href: '/' },
        { key: 'security', label: 'Security', icon: <ShieldCheck />, href: '/security' },
        { key: 'design', label: 'Design', icon: <Palette />, href: '/dev/ui' },
      ]}
      active="home"
      user={{ name: me.name, role: me.roles.map((r) => ROLE_NAMES[r] ?? r).join(', ') }}
      banner={offline}
      onNavigate={(href) => void navigate({ to: href })}
    >
      <PageHeader eyebrow={tenant.shortName} title={t.home.greeting(me.name)}>
        {t.home.lead}
      </PageHeader>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-2">
          <EmptyState title="No lab today">
            Your professor plans labs here. When one is set for your batch, it appears on this page.
          </EmptyState>
        </Card>
        <Card className="flex flex-col gap-3 p-6">
          <h2 className="font-display text-xl font-semibold">{me.name}</h2>
          <p className="text-text-muted">{me.email}</p>
          <div className="mt-auto flex flex-wrap gap-2 pt-4">
            <Button variant="secondary" onClick={() => void navigate({ to: '/security' })}>
              <ShieldCheck aria-hidden className="size-4" />
              {t.home.security}
            </Button>
            <Button variant="ghost" onClick={() => void signOut()}>
              {t.home.signOut}
            </Button>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
