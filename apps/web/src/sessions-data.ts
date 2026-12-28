// Lab sessions as the API returns them (J3), shared by the home screen and the sessions screen.
import { offlineFirst } from './offline/sync.ts';

export interface Session {
  id: string;
  kind: 'kitchen_lab' | 'outside_activity';
  batchId: string;
  batchName: string;
  subjectId: string | null;
  subjectName: string | null;
  scheduledOn: string;
  startTime: string;
  startsAt: string;
  uploadWindowMinutes: number;
  /** When photos stop being accepted: after the window, or later if a professor extended it. */
  uploadClosesAt: string;
  allowAlternateDish: boolean;
  copiedFromSessionId: string | null;
  status: string;
  dishes: {
    id: string;
    code: string;
    name: string;
    archived: boolean;
    kind?: 'dish' | 'activity';
  }[];
  canManage: boolean;
  /** Phase 15d: the lab, the end, the pax, when students see it, and the menu's settings. */
  labId: string | null;
  labName: string | null;
  endTime: string | null;
  endsAt: string | null;
  pax: number | null;
  publishState: 'draft' | 'scheduled' | 'published';
  publishedAt: string | null;
  /** publishedAt in the college's time, "2026-11-30T18:00" (audit A60). Absent in a copy kept from before. */
  publishAtLocal?: string | null;
  /** The version the planner sends back with a change (audit A24). */
  updatedAt?: string;
  labClashAccepted: boolean;
  /** Until when students pick their dishes (Phase 15e); null, picking never closes. */
  pickingClosesAt: string | null;
  items: {
    dishId: string;
    courseId: string | null;
    pax: number | null;
    /** null: no limit. */
    teamSize: number | null;
    note: string | null;
    /** Students on this dish: its places taken. */
    taken: number;
    /** Its teams so far, with how many students each has (Phase 21a). A menu kept on the phone from before teams has none. */
    teams?: { no: number; students: number }[];
  }[];
}

/** "09:30" and 30 minutes is "10:00": the session's own day and zone, so no device zone. */
export function addMinutes(time: string, minutes: number): string {
  const [h = 0, m = 0] = time.split(':').map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export type Range = 'today' | 'upcoming' | 'past';

/** "Today" is the college's day by the server's clock, so the server picks the range. */
export const sessionsQuery = (range: Range) =>
  offlineFirst<{ today: string; sessions: Session[] }>(
    ['sessions', range],
    `/api/sessions?range=${range}`,
  );

/** A YYYY-MM-DD day as "Mon, 7 Dec". The day is already the college's, so no zone shift. */
export const dayLabel = (day: string) =>
  new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(day));
