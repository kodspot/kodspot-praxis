// Taking attendance (J6.1, J6.2, J6.5, J6.6), for the professors of a batch. Open the window: the
// screen shows a code that changes every 5 seconds, made here from the window's secret and the
// server's clock, with six digits to type under it. The roster updates live as students scan. Close
// it when the class is in. Any entry can be changed by hand with a reason, and its history read.
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingList,
  NoPermissionState,
  PageHeader,
  SelectField,
  Sheet,
  TextField,
} from '@praxis/ui';
import { attendanceCode, fromBase64url, stepAt, type AttendanceCode } from '@praxis/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { encode } from 'uqr';
import { useEffect, useMemo, useState } from 'react';
import { Problem, useAction } from '../action.tsx';
import { ApiError, apiJson, type Bootstrap, type Me } from '../api.ts';
import { at } from '../messages-attendance.ts';
import { t } from '../messages.ts';
import { BackLink } from '../back-link.tsx';
import { Shell } from '../shell.tsx';
import { dateLabel } from '../dates.ts';

export interface ServerWindow {
  id: string;
  secret: string;
  stepSeconds: number;
  serverTime: number;
  closesAt: string;
}
/** With the gap between the server's clock and this one, taken when the answer arrived. */
export type Window = ServerWindow & { offset: number };
interface Entry {
  id: string;
  studentId: string;
  status: string;
  method: string;
  markedAt: string;
  flags: string[];
  hasSelfie: boolean;
  correctionReason: string | null;
}
export interface Roster {
  session: {
    id: string;
    kind: string;
    scheduledOn: string;
    batchName: string;
    startsAt: string;
    /** When attendance opens and closes by itself (Phase 15g); null when it does not. */
    autoOpensAt: string | null;
    autoClosesAt: string | null;
  };
  window: Window | null;
  /** The server's clock less this one's, when the roster came. */
  offset: number;
  students: { id: string; name: string; urn: string | null }[];
  entries: Entry[];
}

export const time = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { timeStyle: 'short' }).format(new Date(iso));
export const withOffset = (w: ServerWindow): Window => ({
  ...w,
  offset: w.serverTime - Date.now(),
});

/**
 * Opens the window by itself around the start (Phase 15g), by the server's clock. The server opens
 * it once a start only, so a window closed early stays closed; any refusal ends the trying.
 */
export function useAutoOpen(
  session: Roster['session'],
  offset: number,
  window: Window | null,
  setWindow: (w: Window) => void,
) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const { id, autoOpensAt: opens, autoClosesAt: closes } = session;
    if (window || done || opens === null || closes === null) return undefined;
    const check = () => {
      const now = Date.now() + offset;
      if (now < Date.parse(opens) || now >= Date.parse(closes)) return;
      setDone(true);
      apiJson<ServerWindow>(`/api/sessions/${id}/attendance/window?auto=1`, 'POST')
        .then((w) => setWindow(withOffset(w)))
        // Opened once already, or no longer around the start: the button is there.
        .catch(() => undefined);
    };
    check();
    const timer = setInterval(check, 5_000);
    return () => clearInterval(timer);
  }, [window, done, session, offset, setWindow]);
}

/** "Opens by itself at 09:15 and closes at 09:45", before that time by the server's clock. */
export function autoNote(
  session: { autoOpensAt: string | null; autoClosesAt: string | null },
  offset: number,
): string | null {
  const { autoOpensAt: opens, autoClosesAt: closes } = session;
  if (opens === null || closes === null || Date.now() + offset >= Date.parse(opens)) return null;
  return at.window.auto(time(opens), time(closes));
}

export default function AttendanceWindowScreen({
  data,
  me,
  sessionId,
}: {
  data: Bootstrap;
  me: Me;
  sessionId: string;
}) {
  const roster = useQuery({
    queryKey: ['attendance', 'roster', sessionId],
    queryFn: async () => {
      const r = await apiJson<
        Omit<Roster, 'window' | 'offset'> & { window: ServerWindow | null; serverTime: number }
      >(`/api/sessions/${sessionId}/attendance`);
      return {
        ...r,
        window: r.window ? withOffset(r.window) : null,
        offset: r.serverTime - Date.now(),
      };
    },
  });
  let body;
  if (roster.error instanceof ApiError && roster.error.status === 404)
    body = <EmptyState title={at.window.notFound} />;
  else if (roster.error instanceof ApiError && roster.error.status === 403)
    body = <NoPermissionState title={at.window.noPermission} />;
  else if (roster.error)
    body = (
      <ErrorState
        title={navigator.onLine ? at.window.unreachable : t.app.offlineAction}
        onRetry={() => void roster.refetch()}
        retryLabel={t.app.retry}
      />
    );
  else if (!roster.data) body = <LoadingList rows={4} label={at.window.loading} />;
  else body = <Taking roster={roster.data} />;
  return (
    <Shell data={data} me={me} active="sessions">
      <BackLink to="/sessions" label={t.nav.backTo(t.nav.sessions)} />
      <PageHeader
        eyebrow={
          roster.data
            ? `${roster.data.session.batchName} · ${dateLabel(roster.data.session.scheduledOn)}`
            : undefined
        }
        title={at.window.title}
      />
      {body}
    </Shell>
  );
}

function Taking({ roster }: { roster: Roster }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [window, setWindow] = useState<Window | null>(roster.window);
  const [entries, setEntries] = useState<Entry[]>(roster.entries);
  const [correcting, setCorrecting] = useState<{ id: string; name: string }>();
  const [releasing, setReleasing] = useState<{ id: string; name: string }>();
  const [selfie, setSelfie] = useState<{ entryId: string; name: string }>();
  const [history, setHistory] = useState<string>();
  const navigate = useNavigate();
  useAutoOpen(roster.session, roster.offset, window, setWindow);
  useEffect(() => setEntries(roster.entries), [roster.entries]);
  // A refetch (another tab opened or closed the window) wins over what this screen last knew.
  useEffect(() => setWindow(roster.window), [roster.window]);

  // The live roster, while the window is open.
  useEffect(() => {
    if (!window) return undefined;
    const events = new EventSource(`/api/attendance/windows/${window.id}/stream`);
    events.addEventListener('roster', (event) => {
      const parsed: unknown = JSON.parse(String(event.data));
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own stream, from EntryView
      if (Array.isArray(parsed)) setEntries(parsed as Entry[]);
    });
    events.addEventListener('closed', () => {
      events.close();
      setWindow(null);
      void queryClient.invalidateQueries({ queryKey: ['attendance', 'roster', roster.session.id] });
    });
    return () => events.close();
  }, [window, queryClient, roster.session.id]);

  const byStudent = new Map(entries.map((e) => [e.studentId, e]));
  const present = entries.filter((e) => e.status === 'present' || e.status === 'late').length;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
      <Card className="flex flex-col items-center gap-3 p-5">
        <Problem>{action.error}</Problem>
        {window ? (
          <>
            <Code window={window} />
            <p className="text-sm text-text-muted">{at.window.closesAt(time(window.closesAt))}</p>
            <Button
              variant="danger"
              loading={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await apiJson(`/api/attendance/windows/${window.id}/close`, 'POST');
                  setWindow(null);
                  await queryClient.invalidateQueries({
                    queryKey: ['attendance', 'roster', roster.session.id],
                  });
                })
              }
            >
              {at.window.close}
            </Button>
          </>
        ) : (
          <>
            <p className="text-text-muted">{at.window.closed}</p>
            {autoNote(roster.session, roster.offset) ? (
              <p className="text-center text-sm text-text-muted">
                {autoNote(roster.session, roster.offset)}
              </p>
            ) : null}
            <Button
              size="lg"
              loading={action.busy}
              onClick={() =>
                void action.run(async () => {
                  setWindow(
                    withOffset(
                      await apiJson<ServerWindow>(
                        `/api/sessions/${roster.session.id}/attendance/window`,
                        'POST',
                      ),
                    ),
                  );
                })
              }
            >
              {at.window.open}
            </Button>
          </>
        )}
        <Button
          variant="ghost"
          onClick={() => void navigate({ to: `/sessions/${roster.session.id}/screen` })}
        >
          {at.screen.open}
        </Button>
      </Card>
      <Card className="flex flex-col gap-2 p-5">
        <h2 className="font-display text-lg font-semibold" role="status">
          {at.window.count(present, roster.students.length)}
        </h2>
        <ul className="flex flex-col">
          {roster.students.map((s) => {
            const entry = byStudent.get(s.id);
            return (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-b-0"
              >
                <span className="flex flex-col">
                  <span className="font-medium">
                    {s.name}
                    {s.urn ? <span className="font-normal text-text-muted"> · {s.urn}</span> : null}
                  </span>
                  <span className="flex flex-wrap items-center gap-1 text-sm text-text-muted">
                    {entry ? (
                      <>
                        <Badge tone={entry.status === 'present' ? 'success' : 'neutral'}>
                          {at.window.statuses[entry.status] ?? entry.status}
                        </Badge>
                        {time(entry.markedAt)}
                        {entry.method === 'manual' ? ` · ${at.window.manual}` : ''}
                        {entry.flags.map((flag) => (
                          <Badge key={flag} tone="warning">
                            {at.window.flags[flag] ?? flag}
                          </Badge>
                        ))}
                      </>
                    ) : (
                      at.window.notYet
                    )}
                  </span>
                </span>
                <span className="flex gap-1">
                  {entry ? (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        void apiJson<{
                          history: {
                            to: string;
                            by: string | null;
                            reason: string | null;
                            at: string;
                          }[];
                        }>(`/api/attendance/entries/${entry.id}/history`).then((h) =>
                          setHistory(
                            h.history
                              .map(
                                (line) =>
                                  `${at.window.historyLine(at.window.statuses[line.to] ?? line.to, line.by, time(line.at))}${line.reason ? `: ${line.reason}` : ''}`,
                              )
                              .join('\n'),
                          ),
                        )
                      }
                    >
                      {at.window.history}
                    </Button>
                  ) : null}
                  {entry?.hasSelfie ? (
                    <Button
                      variant="ghost"
                      onClick={() => setSelfie({ entryId: entry.id, name: s.name })}
                    >
                      {at.window.selfie}
                    </Button>
                  ) : null}
                  <Button variant="ghost" onClick={() => setReleasing({ id: s.id, name: s.name })}>
                    {at.window.release}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => setCorrecting({ id: s.id, name: s.name })}
                  >
                    {at.window.correct}
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
      {correcting ? (
        <Correct
          sessionId={roster.session.id}
          student={correcting}
          current={byStudent.get(correcting.id)?.status ?? 'present'}
          onDone={(entry) => {
            setEntries((all) => [...all.filter((e) => e.studentId !== entry.studentId), entry]);
            setCorrecting(undefined);
          }}
          onCancel={() => setCorrecting(undefined)}
        />
      ) : null}
      {releasing ? <Release student={releasing} onClose={() => setReleasing(undefined)} /> : null}
      {selfie ? <Selfie {...selfie} onClose={() => setSelfie(undefined)} /> : null}
      <Sheet
        open={history !== undefined}
        onOpenChange={(open) => (open ? undefined : setHistory(undefined))}
        title={at.window.historyTitle}
      >
        <p className="whitespace-pre-wrap text-sm">{history}</p>
      </Sheet>
    </div>
  );
}

/** An entry's selfie, fetched each time it is opened (never cached; each view is audited). */
function Selfie({
  entryId,
  name,
  onClose,
}: {
  entryId: string;
  name: string;
  onClose: () => void;
}) {
  const [gone, setGone] = useState(false);
  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={at.window.selfieTitle(name)}
    >
      {gone ? (
        <p className="text-sm text-text-muted">{at.window.selfieGone}</p>
      ) : (
        <img
          src={`/api/attendance/entries/${entryId}/selfie`}
          alt={at.window.selfieTitle(name)}
          className="mx-auto max-h-[70vh] rounded-md"
          onError={() => setGone(true)}
        />
      )}
    </Sheet>
  );
}

/** Releases a student's phone, with a reason, so they can set up a new one (J6.4). */
function Release({
  student,
  onClose,
}: {
  student: { id: string; name: string };
  onClose: () => void;
}) {
  const action = useAction();
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string>();
  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={at.window.releaseTitle(student.name)}
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">{at.window.releaseLead}</p>
        <Problem>{action.error}</Problem>
        {done ? (
          <p role="status">{done}</p>
        ) : (
          <>
            <TextField
              label={at.window.reason}
              description={at.window.reasonHint}
              value={reason}
              maxLength={500}
              error={action.issues.reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button
              wide
              loading={action.busy}
              disabled={reason.trim().length < 3}
              onClick={() =>
                void action.run(async () => {
                  const { released } = await apiJson<{ released: boolean }>(
                    `/api/people/${student.id}/device/release`,
                    'POST',
                    { reason },
                  );
                  setDone(released ? at.window.released : at.window.notBound);
                })
              }
            >
              {at.window.release}
            </Button>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** The code on the screen: new every step, by the server's clock. */
export function Code({ window }: { window: Window }) {
  const { offset } = window;
  const secret = useMemo(() => fromBase64url(window.secret), [window]);
  const [code, setCode] = useState<AttendanceCode>();
  useEffect(() => {
    let step = -1;
    const tick = () => {
      const now = stepAt(Date.now() + offset, window.stepSeconds);
      if (now === step) return;
      step = now;
      void attendanceCode(secret, window.id, now).then(setCode);
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [offset, secret, window]);
  return <Shown qr={code?.qr ?? ''} typed={code?.typed ?? ''} />;
}

/** The code for students: the picture to scan, and the digits to type. */
export function Shown({
  qr,
  typed,
  large = false,
}: {
  qr: string;
  typed: string;
  large?: boolean;
}) {
  const matrix = useMemo(() => (qr ? encode(qr, { ecc: 'M', border: 2 }).data : []), [qr]);
  return (
    <>
      <p className="text-sm text-text-muted">{at.window.show}</p>
      <svg
        role="img"
        aria-label={at.window.show}
        viewBox={`0 0 ${matrix.length} ${matrix.length}`}
        className={`aspect-square w-full bg-white ${large ? 'max-w-[min(62dvh,40rem)] lg:w-[min(62dvh,40rem)]' : 'max-w-sm'}`}
        shapeRendering="crispEdges"
      >
        {matrix.flatMap((row, y) =>
          row.map((dark, x) =>
            dark ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#000" /> : null,
          ),
        )}
      </svg>
      <p className="text-sm text-text-muted">{at.window.typed}</p>
      <p className="font-mono text-3xl font-semibold tracking-[0.3em]" data-testid="typed-code">
        {typed}
      </p>
    </>
  );
}

function Correct({
  sessionId,
  student,
  current,
  onDone,
  onCancel,
}: {
  sessionId: string;
  student: { id: string; name: string };
  current: string;
  onDone: (entry: Entry) => void;
  onCancel: () => void;
}) {
  const action = useAction();
  const [status, setStatus] = useState(current);
  const [reason, setReason] = useState('');
  return (
    <Sheet
      open
      onOpenChange={(open) => (open ? undefined : onCancel())}
      title={at.window.correctTitle(student.name)}
    >
      <div className="flex flex-col gap-3">
        <Problem>{action.error}</Problem>
        <SelectField
          label={at.window.status}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={Object.entries(at.window.statuses).map(([value, label]) => ({ value, label }))}
        />
        <TextField
          label={at.window.reason}
          description={at.window.reasonHint}
          value={reason}
          maxLength={500}
          error={action.issues.reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Button
          wide
          loading={action.busy}
          disabled={reason.trim().length < 3}
          onClick={() =>
            void action.run(async () => {
              onDone(
                await apiJson<Entry>(`/api/sessions/${sessionId}/attendance/${student.id}`, 'PUT', {
                  status,
                  reason,
                }),
              );
            })
          }
        >
          {at.window.save}
        </Button>
      </div>
    </Sheet>
  );
}
