// Words for My records: every record of the student's, newest first. Loaded with that screen.
import type { Filter, RecordStatus } from './screens/my-records.tsx';

export const mr = {
  title: 'My records',
  /** An editable Word file of the student's sheets (Phase 15i). */
  word: {
    download: 'Download as Word',
    making: 'Making the Word file…',
    failed: 'The Word file could not be made. Try again when you are online.',
    title: (name: string) => `Lab records of ${name}`,
    made: (day: string) =>
      `Made on ${day} from the app. Change it in Word as you like: your sheets in the app stay as they were.`,
    sheet: (no: number, dish: string) => `Sheet ${no} · ${dish}`,
    meta: (day: string, pax: number) => `${day} · ${pax} pax`,
    cooking: (minutes: number) => `Cooking time ${minutes} min`,
    temperature: (c: number) => `${c} °C`,
    columns: ['Ingredient', 'Quantity', 'Unit', 'Mise en place', 'Amount'],
    total: (rupees: string) => `Total ${rupees}`,
    method: 'Method',
    notes: 'Notes',
    status: { draft: 'Not submitted yet', submitted: 'Submitted', reviewed: 'Reviewed' } as Record<
      string,
      string
    >,
    signed: (name: string, day: string) => `Signed off by ${name} on ${day}`,
    feedback: 'Feedback',
    /** An activity's sheet (ADR-0028). */
    covers: (day: string, covers: number) => `${day} · ${covers} covers`,
    materialColumns: ['Material', 'Quantity', 'Unit'],
    procedure: 'Procedure followed',
    observations: 'Observations',
  },
  lead: 'Every record you have started, newest first. Open one to finish it, or to read your marks and feedback.',
  loading: 'Loading your records',
  unreachable: 'Your records could not be loaded.',
  noPermission: 'Only students keep lab records.',
  emptyTitle: 'No records yet',
  empty: 'When you open a dish in a lab, its record appears here.',
  emptyFilter: 'Nothing here right now.',
  filters: {
    all: 'All',
    toFinish: 'To finish',
    waiting: 'Waiting for review',
    reviewed: 'Reviewed',
  } satisfies Record<Filter, string>,
  status: {
    draft: 'Draft',
    submitted: 'Submitted',
    reviewed: 'Reviewed',
  } satisfies Record<RecordStatus, string>,
  returned: 'Returned: read the note',
  late: 'Late',
  sheet: (n: number) => `Sheet ${n}`,
  stars: (n: number) => `${n} of 5`,
  marks: (awarded: number, max: number) => `${awarded} / ${max}`,
};
