// Profiles (Kishan, 9 Dec 2026): a person fills in what their college asks for; the principal and
// the professors who teach them see it. Required fields are asked for once, after the notice.
import {
  Button,
  Card,
  ErrorState,
  LoadingList,
  PageHeader,
  SelectField,
  TextField,
} from '@praxis/ui';
import { BLOOD_GROUPS, GENDERS, GUARDIAN_RELATIONS, type ProfileGroup } from '@praxis/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { apiJson, field, type Bootstrap, type Me } from '../api.ts';
import { AuthLayout, AuthTitle } from '../brand.tsx';
import { pr } from '../messages-profile.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { useRefreshBootstrap } from './auth.tsx';

type Mode = 'required' | 'optional' | 'hidden';
interface Profile {
  gender: string | null;
  phone: string | null;
  guardianName: string | null;
  guardianRelation: string | null;
  guardianPhone: string | null;
  bloodGroup: string | null;
}
export interface ProfileView {
  profile: Profile;
  modes: Record<ProfileGroup, Mode>;
  student: boolean;
}

const ownQuery = {
  queryKey: ['profile'],
  queryFn: () => apiJson<ProfileView>('/api/me/profile'),
};

const asked = (view: ProfileView, group: ProfileGroup) =>
  view.modes[group] !== 'hidden' && (group !== 'guardian' || view.student);

const options = (labels: Record<string, string>, values: readonly string[]) => [
  { value: '', label: pr.choose },
  ...values.map((value) => ({ value, label: labels[value] ?? value })),
];

const orNull = (form: FormData, name: string) => field(form, name).trim() || null;

function ProfileForm({
  view,
  submitLabel,
  onSaved,
}: {
  view: ProfileView;
  submitLabel: string;
  onSaved: (saved: ProfileView) => Promise<void>;
}) {
  const action = useAction();
  const { profile } = view;
  const hint = (group: ProfileGroup, extra?: string) =>
    [view.modes[group] === 'required' ? pr.required : null, extra].filter(Boolean).join('. ') ||
    undefined;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      const saved = await apiJson<ProfileView>('/api/me/profile', 'PUT', {
        gender: orNull(form, 'gender'),
        phone: orNull(form, 'phone'),
        guardianName: orNull(form, 'guardianName'),
        guardianRelation: orNull(form, 'guardianRelation'),
        guardianPhone: orNull(form, 'guardianPhone'),
        bloodGroup: orNull(form, 'bloodGroup'),
      });
      await onSaved(saved);
    });
  }
  const groups = (['gender', 'phone', 'guardian', 'bloodGroup'] as const).filter((g) =>
    asked(view, g),
  );
  if (groups.length === 0) return <p className="text-text-muted">{pr.nothingAsked}</p>;
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {asked(view, 'gender') ? (
        <SelectField
          label={pr.gender}
          name="gender"
          description={hint('gender')}
          defaultValue={profile.gender ?? ''}
          error={action.issues.gender}
          options={options(pr.genders, GENDERS)}
        />
      ) : null}
      {asked(view, 'phone') ? (
        <TextField
          label={pr.phone}
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          description={hint('phone', pr.phoneHint)}
          defaultValue={profile.phone ?? ''}
          error={action.issues.phone}
        />
      ) : null}
      {asked(view, 'guardian') ? (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 font-semibold">{pr.guardian}</legend>
          {view.modes.guardian === 'required' ? (
            <p className="-mt-2 text-sm text-text-muted">{pr.required}</p>
          ) : null}
          <TextField
            label={pr.guardianName}
            name="guardianName"
            defaultValue={profile.guardianName ?? ''}
            error={action.issues.guardianName}
          />
          <SelectField
            label={pr.guardianRelation}
            name="guardianRelation"
            defaultValue={profile.guardianRelation ?? ''}
            error={action.issues.guardianRelation}
            options={options(pr.relations, GUARDIAN_RELATIONS)}
          />
          <TextField
            label={pr.guardianPhone}
            name="guardianPhone"
            type="tel"
            inputMode="tel"
            defaultValue={profile.guardianPhone ?? ''}
            error={action.issues.guardianPhone}
          />
        </fieldset>
      ) : null}
      {asked(view, 'bloodGroup') ? (
        <SelectField
          label={pr.bloodGroup}
          name="bloodGroup"
          description={hint('bloodGroup', pr.bloodGroupHint)}
          defaultValue={profile.bloodGroup ?? ''}
          error={action.issues.bloodGroup}
          options={options(
            Object.fromEntries(BLOOD_GROUPS.map((b) => [b, b === 'unknown' ? pr.bloodUnknown : b])),
            BLOOD_GROUPS,
          )}
        />
      ) : null}
      <Problem>{action.error}</Problem>
      <Button type="submit" size="lg" wide loading={action.busy}>
        {submitLabel}
      </Button>
    </form>
  );
}

function Loaded({
  query,
  children,
}: {
  query: { data: ProfileView | undefined; error: unknown; refetch: () => unknown };
  children: (view: ProfileView) => React.ReactNode;
}) {
  if (query.error)
    return (
      <ErrorState
        title={navigator.onLine ? pr.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  if (!query.data) return <LoadingList rows={3} label={pr.loading} />;
  return <>{children(query.data)}</>;
}

/** The person's own profile, from the account menu. */
export default function ProfileScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const queryClient = useQueryClient();
  const refresh = useRefreshBootstrap();
  const query = useQuery(ownQuery);
  const [notice, setNotice] = useState<string>();
  return (
    <Shell data={data} me={me} active="profile">
      <PageHeader title={pr.title}>{pr.lead}</PageHeader>
      <Card className="flex max-w-xl flex-col gap-4 p-6">
        <Notice>{notice}</Notice>
        <Loaded query={query}>
          {(view) => (
            <ProfileForm
              // A fresh form after each save, with what the server kept.
              key={JSON.stringify(view.profile)}
              view={view}
              submitLabel={pr.save}
              onSaved={async (saved) => {
                queryClient.setQueryData(['profile'], saved);
                setNotice(pr.saved);
                await refresh();
              }}
            />
          )}
        </Loaded>
      </Card>
    </Shell>
  );
}

/** Asked once, after the notice, while the college requires something not yet given. */
export function ProfileGate({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const query = useQuery(ownQuery);
  return (
    <AuthLayout college={college}>
      <span
        aria-hidden
        className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink"
      >
        <UserRound className="size-6" />
      </span>
      <AuthTitle>{pr.completeTitle}</AuthTitle>
      <p className="mb-6 mt-2 text-text-muted">{pr.completeLead}</p>
      <Loaded query={query}>
        {(view) =>
          (['gender', 'phone', 'guardian', 'bloodGroup'] as const).some(
            (g) => asked(view, g) && view.modes[g] === 'required',
          ) ? (
            <ProfileForm view={view} submitLabel={pr.continue} onSaved={refresh} />
          ) : (
            // The college stopped asking meanwhile: nothing to do but go on.
            <Button size="lg" wide onClick={() => void refresh()}>
              {pr.continue}
            </Button>
          )
        }
      </Loaded>
      <a
        href="/privacy"
        className="mt-6 block text-center text-sm font-semibold text-accent-ink underline underline-offset-4"
      >
        {pr.privacyLink}
      </a>
    </AuthLayout>
  );
}

/** Someone else's profile, read only: in the principal's person sheet, or for their professor. */
export function PersonProfile({ personId }: { personId: string }) {
  const query = useQuery({
    queryKey: ['people', personId, 'profile'],
    queryFn: () => apiJson<ProfileView>(`/api/people/${personId}/profile`),
  });
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-display text-lg font-semibold">{pr.title}</h3>
      <Loaded query={query}>
        {(view) => {
          const { profile } = view;
          const rows: { label: string; value: string | null }[] = [];
          if (asked(view, 'gender'))
            rows.push({
              label: pr.gender,
              value: profile.gender ? (pr.genders[profile.gender] ?? null) : null,
            });
          if (asked(view, 'phone')) rows.push({ label: pr.phone, value: profile.phone });
          if (asked(view, 'guardian'))
            rows.push({
              label: pr.guardian,
              value:
                [
                  profile.guardianName,
                  profile.guardianRelation ? pr.relations[profile.guardianRelation] : null,
                  profile.guardianPhone,
                ]
                  .filter(Boolean)
                  .join(' · ') || null,
            });
          if (asked(view, 'bloodGroup'))
            rows.push({
              label: pr.bloodGroup,
              value: profile.bloodGroup === 'unknown' ? pr.bloodUnknown : profile.bloodGroup,
            });
          if (rows.length === 0) return <p className="text-text-muted">{pr.nothingAsked}</p>;
          return (
            <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[auto_1fr]">
              {rows.map(({ label, value }) => (
                <div key={label} className="contents">
                  <dt className="text-sm font-semibold">{label}</dt>
                  <dd className={value ? '' : 'text-text-muted'}>{value ?? pr.notGiven}</dd>
                </div>
              ))}
            </dl>
          );
        }}
      </Loaded>
    </section>
  );
}
