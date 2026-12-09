// Words for My records: every record of the student's, newest first. Loaded with that screen.
import type { Filter, RecordStatus } from './screens/my-records.tsx';

export const mr = {
  title: 'My records',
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
