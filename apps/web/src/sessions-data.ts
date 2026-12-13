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
  dishes: { id: string; code: string; name: string; archived: boolean }[];
  canManage: boolean;
  /** Phase 15d: the lab, the end, the pax, when students see it, and the menu's settings. */
  labId: string | null;
  labName: string | null;
  endTime: string | null;
  endsAt: string | null;
  pax: number | null;
  publishState: 'draft' | 'scheduled' | 'published';
  publishedAt: string | null;
  labClashAccepted: boolean;
  items: {
    dishId: string;
    courseId: string | null;
    pax: number | null;
    /** null: no limit. */
    teamSize: number | null;
    note: string | null;
  }[];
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
