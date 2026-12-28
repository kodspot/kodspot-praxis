// Profiles (Kishan, 9 Dec 2026): a person fills in what their college asks for; the principal and
// the professors who teach them see it. Required fields are asked for once, after the notice.
import {
  Avatar,
  Button,
  Card,
  ErrorState,
  LoadingList,
  PageHeader,
  PickerField,
  SelectField,
  Switch,
  TextField,
} from '@praxis/ui';
import {
  AVATAR_KEYS,
  AVATARS,
  BLOOD_GROUPS,
  GENDERS,
  GUARDIAN_RELATIONS,
  type ProfileGroup,
} from '@praxis/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserRound } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { apiJson, field, type Bootstrap, type Me } from '../api.ts';
import { AuthLayout, AuthTitle } from '../brand.tsx';
import { pr } from '../messages-profile.ts';
import { compressPhoto } from '../photo.ts';
import { avatarProps, ownPhoto, photoAsBase64 } from '../picture.ts';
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
      <PictureCard name={me.name} />
      <Card className="mt-5 flex max-w-xl flex-col gap-4 p-6">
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
            <dl className="grid grid-cols-[minmax(6.5rem,auto)_1fr] gap-x-4 gap-y-3 rounded-md bg-surface-sunken p-4">
              {rows.map(({ label, value }) => (
                <div key={label} className="contents">
                  <dt className="text-sm text-text-muted">{label}</dt>
                  <dd className={value ? 'min-w-0 break-words font-medium' : 'text-text-muted'}>
                    {/* A phone number rings from the sheet: this is for an emergency in the kitchen. */}
                    {value && label === pr.phone ? (
                      <a
                        href={`tel:${value}`}
                        className="text-accent-ink underline underline-offset-4"
                      >
                        {value}
                      </a>
                    ) : (
                      (value ?? pr.notGiven)
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          );
        }}
      </Loaded>
    </section>
  );
}

interface PictureView {
  mode: 'avatars' | 'avatars_and_photo' | 'photo';
  avatar: string | null;
  hasPhoto: boolean;
  shown: { avatar: string | null; photoId: string | null };
  consent: { on: boolean; locked: boolean };
}

const pictureQuery = {
  queryKey: ['picture'],
  queryFn: () => apiJson<PictureView>('/api/me/picture'),
};

const titled = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

/** An avatar from the set, or a photo with its own consent, as the college allows. */
function PictureCard({ name }: { name: string }) {
  const query = useQuery(pictureQuery);
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-6">
      <h2 className="font-display text-xl font-semibold">{pr.picture.title}</h2>
      <p className="text-sm text-text-muted">{pr.picture.lead}</p>
      {query.error ? (
        <ErrorState
          title={navigator.onLine ? pr.picture.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      ) : query.data ? (
        <PictureChoices name={name} view={query.data} />
      ) : (
        <LoadingList rows={2} label={pr.picture.loading} />
      )}
    </Card>
  );
}

function PictureChoices({ name, view }: { name: string; view: PictureView }) {
  const queryClient = useQueryClient();
  const refresh = useRefreshBootstrap();
  const action = useAction();
  const file = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string>();
  const change = (work: () => Promise<PictureView | undefined>) =>
    void action.run(async () => {
      setNotice(undefined);
      const next = await work();
      if (!next) return;
      queryClient.setQueryData(['picture'], next);
      setNotice(pr.picture.saved);
      // The menu's picture, and the privacy screen's switch, follow.
      await Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: ['privacy'] })]);
    });
  const pick = (picked: File) =>
    change(async () => {
      let jpeg: string;
      try {
        jpeg = await photoAsBase64(picked, (f) => compressPhoto(f, 1024));
      } catch {
        action.setError(pr.picture.tooLarge);
        return undefined;
      }
      return apiJson<PictureView>('/api/me/picture/photo', 'PUT', { jpeg });
    });
  const avatars = view.mode !== 'photo';
  const photos = view.mode !== 'avatars';
  return (
    <div className="flex flex-col gap-5">
      <Avatar name={name} {...avatarProps(view.shown, ownPhoto)} className="size-20 text-2xl" />
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {avatars ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-semibold">{pr.picture.avatars}</legend>
          <div className="flex flex-wrap gap-2">
            {AVATAR_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={view.avatar === key}
                aria-label={titled(key)}
                disabled={action.busy}
                onClick={() =>
                  change(() =>
                    apiJson<PictureView>('/api/me/picture/avatar', 'PUT', { avatar: key }),
                  )
                }
                className="inline-flex size-12 items-center justify-center rounded-full border border-border text-2xl transition-colors aria-pressed:border-accent aria-pressed:bg-accent-soft"
              >
                <span aria-hidden>{AVATARS[key]}</span>
              </button>
            ))}
          </div>
          {view.avatar ? (
            <Button
              variant="ghost"
              disabled={action.busy}
              onClick={() =>
                change(() =>
                  apiJson<PictureView>('/api/me/picture/avatar', 'PUT', { avatar: null }),
                )
              }
            >
              {pr.picture.noAvatar}
            </Button>
          ) : null}
        </fieldset>
      ) : null}
      {photos ? (
        <section className="flex flex-col gap-3" aria-labelledby="photo-title">
          <h3 id="photo-title" className="font-semibold">
            {pr.picture.photo}
          </h3>
          <p className="text-sm text-text-muted">{pr.picture.photoHint}</p>
          {view.consent.locked ? (
            <p className="text-sm font-medium">{pr.picture.locked}</p>
          ) : (
            <Switch
              label={pr.picture.consent}
              checked={view.consent.on}
              onCheckedChange={(on) =>
                change(async () => {
                  await apiJson('/api/me/privacy/consents', 'POST', {
                    purpose: 'profile_photo',
                    on,
                  });
                  return apiJson<PictureView>('/api/me/picture');
                })
              }
            />
          )}
          {view.consent.on ? (
            <>
              <input
                ref={file}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const picked = event.target.files?.[0];
                  event.target.value = '';
                  if (picked) pick(picked);
                }}
              />
              <Button
                variant="secondary"
                loading={action.busy}
                onClick={() => file.current?.click()}
              >
                {view.hasPhoto ? pr.picture.replace : pr.picture.choose}
              </Button>
            </>
          ) : null}
        </section>
      ) : null}
      {/* Removable whatever the college allows now, and whether or not it shows. */}
      {view.hasPhoto ? (
        <Button
          variant="ghost"
          disabled={action.busy}
          onClick={() => change(() => apiJson<PictureView>('/api/me/picture/photo/remove', 'POST'))}
        >
          {pr.picture.remove}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Asked once of a student added without a date of birth (Kishan, 15 Dec 2026): the date, kept only
 * while they are under 18, or their word that they are 18 or over.
 */
export function AgeGate({ college }: { college: string }) {
  const refresh = useRefreshBootstrap();
  const { busy, error, issues, run } = useAction();
  const answer = (body: object) =>
    void run(async () => {
      await apiJson('/api/me/age', 'POST', body);
      await refresh();
    });
  return (
    <AuthLayout college={college}>
      <AuthTitle>{pr.age.title}</AuthTitle>
      <p className="mb-6 mt-2 text-text-muted">{pr.age.lead}</p>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          answer({ dateOfBirth: field(new FormData(event.currentTarget), 'dateOfBirth') });
        }}
      >
        <PickerField
          label={pr.age.date}
          name="dateOfBirth"
          type="date"
          required
          description={pr.age.dateHint}
          error={issues.dateOfBirth}
        />
        <Problem>{error}</Problem>
        <Button type="submit" size="lg" wide loading={busy}>
          {pr.continue}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-text-muted">{pr.age.or}</p>
      <Button
        variant="secondary"
        wide
        className="mt-2"
        disabled={busy}
        onClick={() => answer({ adult: true })}
      >
        {pr.age.adult}
      </Button>
      <a
        href="/privacy"
        className="mt-6 block text-center text-sm font-semibold text-accent-ink underline underline-offset-4"
      >
        {pr.privacyLink}
      </a>
    </AuthLayout>
  );
}
