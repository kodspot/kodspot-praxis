// Scanning attendance (J6.2 to J6.4, J6.7, J6.8), for students: set up this phone once, then scan the
// code on the professor's screen, or type the six digits under it. Optional steps follow the college's
// settings: a fingerprint or face check, a selfie for those who agreed, the location for those who
// agreed (only inside or outside is kept). Loaded when first opened.
import {
  Button,
  Card,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  TextField,
} from '@praxis/ui';
import { parsePoster } from '@praxis/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { auth } from '../auth-client.ts';
import { Notice, Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, type Bootstrap, type Me } from '../api.ts';
import { deviceKey, makeDeviceKey, readCode, signScan, type DeviceKey } from '../attendance.ts';
import { at } from '../messages-attendance.ts';
import { t } from '../messages.ts';
import { useOnline } from '../online.ts';
import { compressPhoto } from '../photo.ts';
import { Shell } from '../shell.tsx';

interface Device {
  bound: boolean;
  thumbprint: string | null;
  userVerification: boolean;
  verifiedRecently: boolean;
  location: boolean;
  selfie: boolean;
  /** The phone this student asked to change to, while it waits (Phase 17d). */
  requestedThumbprint?: string | null;
}
interface Marked {
  status: string;
  markedAt: string;
  flags: string[];
  already: boolean;
}

const time = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { timeStyle: 'short' }).format(new Date(iso));

/** The phone's position, once, for the inside-or-outside check. Null when it is not given. */
function position(): Promise<{ latitude: number; longitude: number; accuracy: number } | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracy: p.coords.accuracy,
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
    );
  });
}

const asBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () =>
      resolve(typeof reader.result === 'string' ? (reader.result.split(',')[1] ?? '') : ''),
    );
    reader.addEventListener('error', () => reject(reader.error ?? new Error('read')));
    reader.readAsDataURL(blob);
  });

export default function AttendanceScreen({
  data,
  me,
  poster,
}: {
  data: Bootstrap;
  me: Me;
  /** A lab poster's code, from its address (/scan/<code>), to send as soon as the phone is ready. */
  poster?: string;
}) {
  const online = useOnline();
  const device = useQuery({
    queryKey: ['attendance', 'device'],
    queryFn: () => apiJson<Device>('/api/attendance/device'),
  });
  const key = useQuery({
    queryKey: ['attendance', 'key'],
    queryFn: async () => (await deviceKey()) ?? null,
  });
  const privacy = useQuery({
    queryKey: ['privacy'],
    queryFn: () => apiJson<{ purposes: { key: string; on: boolean }[] }>('/api/me/privacy'),
  });
  let body;
  if (device.error instanceof ApiError && device.error.status === 403)
    body = <NoPermissionState title={at.scan.noPermission} />;
  else if (!online) body = <ErrorState title={at.scan.offline} />;
  else if (device.error)
    body = (
      <ErrorState
        title={at.scan.unreachable}
        onRetry={() => void device.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (privacy.error)
    body = (
      <ErrorState
        title={at.scan.privacyUnreachable}
        onRetry={() => void privacy.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!device.data || key.isPending || !privacy.data)
    body = <LoadingList rows={2} label={at.scan.loading} />;
  else if (!device.data.bound) body = <SetUp existing={key.data ?? null} />;
  else if (key.data?.thumbprint !== device.data.thumbprint)
    body = (
      <OtherPhone
        existing={key.data ?? null}
        asked={!!key.data && device.data.requestedThumbprint === key.data.thumbprint}
      />
    );
  else {
    const consent = new Map(privacy.data.purposes.map((p) => [p.key, p.on]));
    body = (
      <Scanner
        device={device.data}
        phone={key.data}
        wantsLocation={device.data.location && consent.get('location_check') === true}
        wantsSelfie={device.data.selfie && consent.get('selfie_attendance') === true}
        {...(poster ? { poster } : {})}
      />
    );
  }
  return (
    <Shell data={data} me={me} active="attendance">
      <PageHeader title={at.scan.title}>{poster ? at.scan.posterLead : at.scan.lead}</PageHeader>
      {body}
    </Shell>
  );
}

/**
 * Signed in on a phone that is not the one set up: ask to use this one (Kishan, 15 Dec 2026). The
 * principal or a professor of the student's batch approves it, and this phone is set up.
 */
function OtherPhone({ existing, asked }: { existing: DeviceKey | null; asked: boolean }) {
  const queryClient = useQueryClient();
  const action = useAction();
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-display text-lg font-semibold">
        {asked ? at.scan.askedTitle : at.scan.otherPhoneTitle}
      </h2>
      <p className="text-text-muted">{asked ? at.scan.asked : at.scan.otherPhone}</p>
      <Problem>{action.error}</Problem>
      {asked ? null : (
        <Button
          size="lg"
          loading={action.busy}
          onClick={() =>
            void action.run(async () => {
              const phone = existing ?? (await makeDeviceKey());
              await apiJson('/api/attendance/device/change-request', 'POST', {
                publicKey: phone.publicKey,
              });
              await queryClient.invalidateQueries({ queryKey: ['attendance'] });
            })
          }
        >
          {at.scan.askAction}
        </Button>
      )}
    </Card>
  );
}

function SetUp({ existing }: { existing: DeviceKey | null }) {
  const queryClient = useQueryClient();
  const action = useAction();
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="font-display text-lg font-semibold">{at.scan.setUpTitle}</h2>
      <p className="text-text-muted">{at.scan.setUp}</p>
      {matchMedia('(pointer: coarse)').matches ? null : (
        <p className="text-sm text-warning">{at.scan.setUpComputer}</p>
      )}
      <Problem>{action.error}</Problem>
      <Button
        size="lg"
        loading={action.busy}
        onClick={() =>
          void action.run(async () => {
            const phone = existing ?? (await makeDeviceKey());
            await apiJson('/api/attendance/device', 'POST', {
              publicKey: phone.publicKey,
            });
            await queryClient.invalidateQueries({ queryKey: ['attendance'] });
          })
        }
      >
        {at.scan.setUpAction}
      </Button>
    </Card>
  );
}

function Scanner({
  device,
  phone,
  wantsLocation,
  wantsSelfie,
  poster,
}: {
  device: Device;
  phone: DeviceKey;
  wantsLocation: boolean;
  wantsSelfie: boolean;
  poster?: string;
}) {
  const queryClient = useQueryClient();
  const action = useAction();
  const verify = useAction();
  const video = useRef<HTMLVideoElement>(null);
  const [scanning, setScanning] = useState(false);
  const [cameraFailed, setCameraFailed] = useState(false);
  const [typed, setTyped] = useState('');
  const [selfie, setSelfie] = useState<string>();
  const [marked, setMarked] = useState<Marked>();
  const picker = useRef<HTMLInputElement>(null);

  const send = (code: string) =>
    action.run(async () => {
      const where = wantsLocation ? await position() : null;
      // A lab's poster never changes, so its scan signs a moment the server gives (ADR-0027).
      const challenge = parsePoster(code)
        ? await apiJson<{ at: number; proof: string }>('/api/attendance/challenge')
        : null;
      const { signature, signedAt } = await signScan(phone, code, challenge?.at);
      const result = await apiJson<Marked>('/api/attendance/scan', 'POST', {
        code,
        thumbprint: phone.thumbprint,
        signature,
        signedAt,
        ...(challenge ? { challenge: challenge.proof } : {}),
        ...(where ? { location: where } : {}),
        ...(selfie ? { selfie } : {}),
      });
      setMarked(result);
      setTyped('');
    });

  // A lab's poster opened by the phone's camera: sent once the phone is ready, unless the college
  // asks for a fingerprint or face first (then the button below sends it, after that).
  const navigate = useNavigate();
  const posterSent = useRef(false);
  // Not before a fingerprint or face check the college asks for, nor before the selfie it asks for.
  const ready = (!device.userVerification || device.verifiedRecently) && (!wantsSelfie || !!selfie);
  useEffect(() => {
    if (!poster || posterSent.current || !ready) return;
    posterSent.current = true;
    void send(poster);
    // send reads the latest state when it runs.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [poster, ready]);

  // The camera runs while scanning; a code read is sent at once.
  useEffect(() => {
    if (!scanning) return undefined;
    const stop = new AbortController();
    let stream: MediaStream | undefined;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const code = await readCode(video.current, stop.signal);
        setScanning(false);
        await send(code);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          setCameraFailed(true);
          setScanning(false);
        }
      }
    })();
    return () => {
      stop.abort();
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
    // send reads the latest state when it runs.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning]);

  // A refused poster leaves the professor's code as the way in (16f review).
  const [useCode, setUseCode] = useState(false);
  // What the last scan did, or why it was refused: shown in the card that was used.
  const outcome = (
    <>
      <Notice>
        {marked
          ? marked.already
            ? at.scan.already(
                at.window.statuses[marked.status] ?? marked.status,
                time(marked.markedAt),
              )
            : marked.status === 'late'
              ? at.scan.late(time(marked.markedAt))
              : at.scan.present(time(marked.markedAt))
          : undefined}
      </Notice>
      {marked && marked.flags.length > 0 ? (
        <ul className="list-disc pl-5 text-sm text-text-muted">
          {marked.flags.map((flag) => (
            <li key={flag}>{at.scan.notes[flag] ?? flag}</li>
          ))}
        </ul>
      ) : null}
      <Problem>{action.error}</Problem>
    </>
  );
  return (
    <div className="flex flex-col gap-4">
      {device.userVerification ? (
        <Card className="flex flex-col gap-2 p-5">
          <h2 className="font-display text-lg font-semibold">{at.scan.verifyTitle}</h2>
          {device.verifiedRecently ? (
            <p className="text-success">{at.scan.verified}</p>
          ) : (
            <>
              <p className="text-sm text-text-muted">{at.scan.verify}</p>
              <Problem>{verify.error}</Problem>
              <Button
                variant="secondary"
                loading={verify.busy}
                onClick={() =>
                  void verify.run(async () => {
                    const result = await (await auth()).signIn.passkey();
                    if (result?.error) {
                      verify.setError(t.signIn.passkeyFailed);
                      return;
                    }
                    await queryClient.invalidateQueries({ queryKey: ['attendance', 'device'] });
                  })
                }
              >
                {at.scan.verifyAction}
              </Button>
            </>
          )}
        </Card>
      ) : null}
      {wantsSelfie ? (
        <Card className="flex flex-col gap-2 p-5">
          <h2 className="font-display text-lg font-semibold">{at.scan.selfieTitle}</h2>
          <p className="text-sm text-text-muted">{at.scan.selfie}</p>
          {selfie ? <p className="text-success">{at.scan.selfieTaken}</p> : null}
          <Button variant="secondary" onClick={() => picker.current?.click()}>
            {at.scan.selfieAction}
          </Button>
          <input
            ref={picker}
            type="file"
            accept="image/*"
            capture="user"
            className="sr-only"
            tabIndex={-1}
            aria-label={at.scan.selfieAction}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              // About 60 KB: enough to recognise a face, well under the scan's size limit.
              if (file) void compressPhoto(file, 720, 0.7).then(asBase64).then(setSelfie);
            }}
          />
        </Card>
      ) : null}
      {poster ? (
        <Card className="flex flex-col gap-2 p-5">
          <h2 className="font-display text-lg font-semibold">{at.scan.posterTitle}</h2>
          {useCode ? null : outcome}
          {marked ? (
            <Button variant="secondary" onClick={() => void navigate({ to: '/' })}>
              {at.scan.goToday}
            </Button>
          ) : (
            <>
              <p className="text-sm text-text-muted">{at.scan.poster}</p>
              <Button size="lg" loading={action.busy} onClick={() => void send(poster)}>
                {action.busy ? at.scan.posterSending : at.scan.send}
              </Button>
              {action.error && !useCode ? (
                <Button variant="secondary" onClick={() => setUseCode(true)}>
                  {at.scan.useCode}
                </Button>
              ) : null}
            </>
          )}
        </Card>
      ) : null}
      {!poster || useCode ? (
        <Card className="flex flex-col gap-3 p-5">
          {outcome}
          {scanning ? (
            <>
              <p className="text-sm text-text-muted">{at.scan.camera}</p>
              <video
                ref={video}
                className="aspect-square w-full rounded-md bg-black object-cover"
                muted
                playsInline
              />
              <Button variant="secondary" onClick={() => setScanning(false)}>
                {at.scan.stop}
              </Button>
            </>
          ) : (
            <Button size="lg" loading={action.busy} onClick={() => setScanning(true)}>
              {at.scan.start}
            </Button>
          )}
          {cameraFailed ? <p className="text-sm text-danger">{at.scan.noCamera}</p> : null}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (/^\d{6}$/.test(typed)) void send(typed);
            }}
          >
            <TextField
              className="min-w-0 flex-1"
              label={at.scan.typed}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              value={typed}
              onChange={(e) => setTyped(e.target.value.replaceAll(/\D/g, ''))}
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={!/^\d{6}$/.test(typed)}
              loading={action.busy}
            >
              {at.scan.send}
            </Button>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
