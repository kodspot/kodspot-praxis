// The principal's settings (J7.3, J7.4, J9.4): whether reviews carry ratings and marks, what
// students see of them, the marks maximum, and which work students may share. Loaded when first
// opened.
import {
  Button,
  Card,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  SelectField,
  Switch,
  TextField,
} from '@praxis/ui';
import { FIELD_MODES, PICTURE_MODES, PROFILE_GROUPS, type ProfileGroup } from '@praxis/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Notice, Problem, useAction, useRecheck } from '../action.tsx';
import { ApiError, apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { at } from '../messages-attendance.ts';
import { au } from '../messages-audit.ts';
import { m } from '../messages-marking.ts';
import { pr } from '../messages-profile.ts';
import { sh } from '../messages-sharing.ts';
import { s } from '../messages-sessions.ts';
import { sc } from '../messages-showcase.ts';
import { t } from '../messages.ts';
import { Shell } from '../shell.tsx';
import { BrandingCard } from './branding-card.tsx';
import { FunctionsCard } from './functions-card.tsx';
import { StoresCard } from './stores-card.tsx';

interface Marking {
  enabled: boolean;
  showRating: boolean;
  showMarks: boolean;
  marksMax: number;
}

export default function SettingsScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const query = useQuery({
    queryKey: ['settings', 'marking'],
    queryFn: () => apiJson<Marking>('/api/settings/marking'),
  });
  let body;
  if (query.error instanceof ApiError && query.error.status === 403)
    body = <NoPermissionState title={m.settings.noPermission} />;
  else if (query.error)
    body = (
      <ErrorState
        title={navigator.onLine ? m.settings.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!query.data) body = <LoadingList rows={3} label={m.settings.loading} />;
  else
    body = (
      <div className="flex flex-col gap-5">
        <BrandingCard />
        <MarkingForm initial={query.data} />
        <SharingCard />
        <AttendanceCard />
        <PracticalsCard />
        <StoresCard />
        <FunctionsCard />
        <ShowcaseCard />
        <ProfilesCard />
        <PicturesCard />
        <MinorsCard />
        {can(me, 'audit.read') ? (
          <Card className="flex max-w-xl flex-col gap-2 p-5">
            <h2 className="font-display text-xl font-semibold">{au.title}</h2>
            <p className="text-sm text-text-muted">{au.openLead}</p>
            <Link
              to="/audit"
              className="w-fit font-semibold text-accent-ink underline underline-offset-4"
            >
              {au.open}
            </Link>
          </Card>
        ) : null}
      </div>
    );
  return (
    <Shell data={data} me={me} active="settings">
      <PageHeader title={m.settings.title}>{m.settings.lead}</PageHeader>
      {body}
    </Shell>
  );
}

function MarkingForm({ initial }: { initial: Marking }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [values, setValues] = useState(initial);
  const [marksMax, setMarksMax] = useState(String(initial.marksMax));
  const [notice, setNotice] = useState<string>();
  const set = (key: 'enabled' | 'showRating' | 'showMarks') => (checked: boolean) =>
    setValues((all) => ({ ...all, [key]: checked }));
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{m.settings.marking}</h2>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      <div>
        <Switch
          label={m.settings.enabled}
          checked={values.enabled}
          onCheckedChange={set('enabled')}
        />
        <p className="text-sm text-text-muted">{m.settings.enabledHint}</p>
      </div>
      {values.enabled ? (
        <>
          <Switch
            label={m.settings.showRating}
            checked={values.showRating}
            onCheckedChange={set('showRating')}
          />
          <Switch
            label={m.settings.showMarks}
            checked={values.showMarks}
            onCheckedChange={set('showMarks')}
          />
          <TextField
            label={m.settings.marksMax}
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            value={marksMax}
            error={action.issues.marksMax}
            onChange={(e) => setMarksMax(e.target.value)}
          />
        </>
      ) : null}
      <Button
        loading={action.busy}
        onClick={() =>
          void action.run(async () => {
            const saved = await apiJson<Marking>('/api/settings/marking', 'PUT', {
              ...values,
              marksMax: Number(marksMax),
            });
            setValues(saved);
            setNotice(m.settings.saved);
            await queryClient.invalidateQueries({ queryKey: ['settings', 'marking'] });
          })
        }
      >
        {m.settings.save}
      </Button>
    </Card>
  );
}

/** Which work students may share (J9.4). */
function SharingCard() {
  const queryClient = useQueryClient();
  const action = useAction();
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['settings', 'sharing'],
    queryFn: () => apiJson<{ reviewedOnly: boolean }>('/api/settings/sharing'),
  });
  let body;
  if (query.error)
    body = (
      <ErrorState
        title={navigator.onLine ? sh.settings.unreachable : t.app.offlineAction}
        onRetry={() => void query.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!query.data) body = <LoadingList rows={1} label={sh.settings.loading} />;
  else {
    const { reviewedOnly } = query.data;
    body = (
      <div>
        <Switch
          label={sh.settings.reviewedOnly}
          checked={reviewedOnly}
          onCheckedChange={(checked) =>
            void action.run(async () => {
              await apiJson('/api/settings/sharing', 'PUT', { reviewedOnly: checked });
              setNotice(m.settings.saved);
              await queryClient.invalidateQueries({ queryKey: ['settings', 'sharing'] });
            })
          }
        />
        <p className="text-sm text-text-muted">{sh.settings.hint}</p>
      </div>
    );
  }
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{sh.settings.title}</h2>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {body}
    </Card>
  );
}

interface AttendanceSettings {
  windowMinutes: number;
  autoMinutes: number;
  userVerification: boolean;
  location: boolean;
  latitude: number;
  longitude: number;
  radiusM: number;
  selfie: boolean;
}

/** How attendance is taken (J6): the window's length, and what a scan is checked against. */
function AttendanceCard() {
  const query = useQuery({
    queryKey: ['settings', 'attendance'],
    queryFn: () => apiJson<AttendanceSettings>('/api/settings/attendance'),
  });
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{at.settings.title}</h2>
      {query.error ? (
        <ErrorState
          title={navigator.onLine ? at.settings.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      ) : query.data ? (
        <AttendanceForm initial={query.data} />
      ) : (
        <LoadingList rows={2} label={at.settings.loading} />
      )}
    </Card>
  );
}

function AttendanceForm({ initial }: { initial: AttendanceSettings }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [values, setValues] = useState(initial);
  // Typed as text, so a half-typed number is not rewritten under the person's fingers.
  const [text, setText] = useState({
    windowMinutes: String(initial.windowMinutes),
    autoMinutes: String(initial.autoMinutes),
    latitude: String(initial.latitude),
    longitude: String(initial.longitude),
    radiusM: String(initial.radiusM || 200),
  });
  const [notice, setNotice] = useState<string>();
  const [hereFailed, setHereFailed] = useState(false);
  const set = (key: 'userVerification' | 'location' | 'selfie') => (checked: boolean) =>
    setValues((all) => ({ ...all, [key]: checked }));
  const type = (key: keyof typeof text) => (e: { target: { value: string } }) =>
    setText((all) => ({ ...all, [key]: e.target.value }));
  const here = () => {
    setHereFailed(false);
    if (!('geolocation' in navigator)) return setHereFailed(true);
    navigator.geolocation.getCurrentPosition(
      (position) =>
        setText((all) => ({
          ...all,
          latitude: position.coords.latitude.toFixed(4),
          longitude: position.coords.longitude.toFixed(4),
        })),
      () => setHereFailed(true),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };
  return (
    <>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      <TextField
        label={at.settings.windowMinutes}
        type="number"
        inputMode="numeric"
        min={1}
        max={120}
        value={text.windowMinutes}
        error={action.issues.windowMinutes}
        onChange={type('windowMinutes')}
      />
      <TextField
        label={at.settings.autoMinutes}
        description={at.settings.autoHint}
        type="number"
        inputMode="numeric"
        min={0}
        max={60}
        value={text.autoMinutes}
        error={action.issues.autoMinutes}
        onChange={type('autoMinutes')}
      />
      <div>
        <Switch
          label={at.settings.userVerification}
          checked={values.userVerification}
          onCheckedChange={set('userVerification')}
        />
        <p className="text-sm text-text-muted">{at.settings.userVerificationHint}</p>
      </div>
      <div>
        <Switch
          label={at.settings.selfie}
          checked={values.selfie}
          onCheckedChange={set('selfie')}
        />
        <p className="text-sm text-text-muted">{at.settings.selfieHint}</p>
      </div>
      <div>
        <Switch
          label={at.settings.location}
          checked={values.location}
          onCheckedChange={set('location')}
        />
        <p className="text-sm text-text-muted">{at.settings.locationHint}</p>
      </div>
      {values.location ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label={at.settings.latitude}
              inputMode="decimal"
              value={text.latitude}
              error={action.issues.latitude}
              onChange={type('latitude')}
            />
            <TextField
              label={at.settings.longitude}
              inputMode="decimal"
              value={text.longitude}
              error={action.issues.longitude}
              onChange={type('longitude')}
            />
          </div>
          <Button variant="secondary" onClick={here}>
            {at.settings.here}
          </Button>
          {hereFailed ? <Problem>{at.settings.hereFailed}</Problem> : null}
          <TextField
            label={at.settings.radius}
            type="number"
            inputMode="numeric"
            min={50}
            max={5000}
            value={text.radiusM}
            error={action.issues.radiusM}
            onChange={type('radiusM')}
          />
        </>
      ) : null}
      <Button
        loading={action.busy}
        onClick={() =>
          void action.run(async () => {
            const saved = await apiJson<AttendanceSettings>('/api/settings/attendance', 'PUT', {
              ...values,
              windowMinutes: Number(text.windowMinutes),
              // Blank is refused, not taken as 0 ("by hand only").
              autoMinutes: text.autoMinutes.trim() === '' ? null : Number(text.autoMinutes),
              // With the check off, the place is kept as it was.
              latitude: values.location ? Number(text.latitude) : initial.latitude,
              longitude: values.location ? Number(text.longitude) : initial.longitude,
              radiusM: values.location ? Number(text.radiusM) : initial.radiusM,
            });
            setValues(saved);
            setNotice(m.settings.saved);
            await queryClient.invalidateQueries({ queryKey: ['settings', 'attendance'] });
          })
        }
      >
        {m.settings.save}
      </Button>
    </>
  );
}

/** Until how long after a practical's start students may pick a dish (Phase 15e). */
function PracticalsCard() {
  const queryClient = useQueryClient();
  const action = useAction();
  const [minutes, setMinutes] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['settings', 'practicals'],
    queryFn: () => apiJson<{ pickingMinutes: number }>('/api/settings/practicals'),
  });
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{s.picking.title}</h2>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {query.error ? (
        <ErrorState
          title={navigator.onLine ? s.picking.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      ) : query.data ? (
        <>
          <TextField
            label={s.picking.minutes}
            description={s.picking.hint}
            type="number"
            inputMode="numeric"
            min={0}
            max={1440}
            value={minutes ?? String(query.data.pickingMinutes)}
            error={action.issues.pickingMinutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
          <Button
            loading={action.busy}
            onClick={() =>
              void action.run(async () => {
                // Blank is not "never closes": the server refuses it and says so.
                const typed = (minutes ?? String(query.data.pickingMinutes)).trim();
                await apiJson('/api/settings/practicals', 'PUT', {
                  pickingMinutes: typed === '' ? null : Number(typed),
                });
                setNotice(m.settings.saved);
                await queryClient.invalidateQueries({ queryKey: ['settings', 'practicals'] });
              })
            }
          >
            {m.settings.save}
          </Button>
        </>
      ) : (
        <LoadingList rows={1} label={s.picking.loading} />
      )}
    </Card>
  );
}

/** How many records of one dish a batch may show (J11.1). */
function ShowcaseCard() {
  const queryClient = useQueryClient();
  const action = useAction();
  const [picks, setPicks] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['settings', 'showcase'],
    queryFn: () => apiJson<{ picksPerDish: number }>('/api/settings/showcase'),
  });
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{sc.settings.title}</h2>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {query.error ? (
        <ErrorState
          title={navigator.onLine ? sc.settings.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      ) : query.data ? (
        <>
          <TextField
            label={sc.settings.picksPerDish}
            description={sc.settings.hint}
            type="number"
            inputMode="numeric"
            min={1}
            max={12}
            value={picks ?? String(query.data.picksPerDish)}
            error={action.issues.picksPerDish}
            onChange={(e) => setPicks(e.target.value)}
          />
          <Button
            loading={action.busy}
            onClick={() =>
              void action.run(async () => {
                await apiJson('/api/settings/showcase', 'PUT', {
                  picksPerDish: Number(picks ?? query.data.picksPerDish),
                });
                setNotice(m.settings.saved);
                await queryClient.invalidateQueries({ queryKey: ['settings', 'showcase'] });
              })
            }
          >
            {m.settings.save}
          </Button>
        </>
      ) : (
        <LoadingList rows={1} label={sc.settings.loading} />
      )}
    </Card>
  );
}

/** Which profile fields the college asks for (Kishan, 9 Dec 2026). */
function ProfilesCard() {
  const queryClient = useQueryClient();
  const action = useAction();
  const [changes, setChanges] = useState<Partial<Record<ProfileGroup, string>>>({});
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['settings', 'profiles'],
    queryFn: () => apiJson<Record<ProfileGroup, string>>('/api/settings/profiles'),
  });
  const modes = FIELD_MODES.map((mode) => ({
    value: mode,
    label: pr.settings.modes[mode] ?? mode,
  }));
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{pr.settings.title}</h2>
      <p className="text-sm text-text-muted">{pr.settings.lead}</p>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {query.error ? (
        <ErrorState
          title={navigator.onLine ? pr.settings.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      ) : query.data ? (
        <>
          {PROFILE_GROUPS.map((group) => (
            <SelectField
              key={group}
              label={pr.settings.groups[group] ?? group}
              value={changes[group] ?? query.data[group]}
              options={modes}
              onChange={(e) => setChanges((all) => ({ ...all, [group]: e.target.value }))}
            />
          ))}
          <Button
            loading={action.busy}
            onClick={() =>
              void action.run(async () => {
                await apiJson('/api/settings/profiles', 'PUT', { ...query.data, ...changes });
                setChanges({});
                setNotice(m.settings.saved);
                await queryClient.invalidateQueries({ queryKey: ['settings', 'profiles'] });
                // Someone's own "still to fill in" may have changed with it.
                await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
              })
            }
          >
            {m.settings.save}
          </Button>
        </>
      ) : (
        <LoadingList rows={2} label={pr.settings.loading} />
      )}
    </Card>
  );
}

/** Avatars, photos, or either (Kishan, 9 Dec 2026). A photo always needs its own consent. */
function PicturesCard() {
  const queryClient = useQueryClient();
  const action = useAction();
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['settings', 'pictures'],
    queryFn: () => apiJson<{ mode: string }>('/api/settings/pictures'),
  });
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{pr.settings.pictures}</h2>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {query.error ? (
        <ErrorState
          title={navigator.onLine ? pr.settings.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      ) : query.data ? (
        <SelectField
          label={pr.settings.pictures}
          description={pr.settings.picturesHint}
          value={query.data.mode}
          disabled={action.busy}
          options={PICTURE_MODES.map((mode) => ({
            value: mode,
            label: pr.settings.pictureModes[mode] ?? mode,
          }))}
          onChange={(e) => {
            const mode = e.target.value;
            void action.run(async () => {
              setNotice(undefined);
              queryClient.setQueryData(
                ['settings', 'pictures'],
                await apiJson<{ mode: string }>('/api/settings/pictures', 'PUT', { mode }),
              );
              setNotice(m.settings.saved);
              // What people show changes with it.
              await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
              await queryClient.invalidateQueries({ queryKey: ['people'] });
            });
          }}
        />
      ) : (
        <LoadingList rows={1} label={pr.settings.loading} />
      )}
    </Card>
  );
}

/** Whether students under 18 need a parent's letter before optional features (Phase 17c). */
function MinorsCard() {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  const action = useAction(recheck);
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['settings', 'minors'],
    queryFn: () => apiJson<{ parentLetter: boolean }>('/api/settings/minors'),
  });
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-semibold">{pr.settings.minors}</h2>
      <p className="text-sm text-text-muted">{pr.settings.minorsLead}</p>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      {query.error ? (
        <ErrorState
          title={navigator.onLine ? pr.settings.unreachable : t.app.offlineAction}
          onRetry={() => void query.refetch()}
          retryLabel={t.app.retry}
        />
      ) : query.data ? (
        <Switch
          label={pr.settings.minorsLetter}
          checked={query.data.parentLetter}
          onCheckedChange={(parentLetter) =>
            void action.run(async () => {
              setNotice(undefined);
              queryClient.setQueryData(
                ['settings', 'minors'],
                await apiJson<{ parentLetter: boolean }>('/api/settings/minors', 'PUT', {
                  parentLetter,
                }),
              );
              setNotice(m.settings.saved);
            })
          }
        />
      ) : (
        <LoadingList rows={1} label={pr.settings.loading} />
      )}
      {recheck.sheet}
    </Card>
  );
}
