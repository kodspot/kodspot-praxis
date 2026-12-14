// The principal's dashboard (Kishan, 9 Dec 2026).
export const d = {
  title: 'Your college at a glance',
  loading: 'Loading the dashboard',
  unreachable: 'The dashboard could not be loaded.',
  students: 'Students',
  professors: 'Professors',
  invited: (n: number) => (n === 1 ? '1 not signed in yet' : `${n} not signed in yet`),
  batches: (n: number) => (n === 1 ? 'in 1 batch' : `in ${n} batches`),
  sessionsToday: (n: number) =>
    n === 0 ? 'No sessions today' : n === 1 ? '1 session today' : `${n} sessions today`,
  recordsWeek: 'Records this week',
  waiting: 'Waiting for review',
  oldest: (days: number) => (days === 1 ? 'the oldest 1 day' : `the oldest ${days} days`),
  noneWaiting: 'Nothing waiting',
  attendance: 'Attendance, last 30 days',
  noAttendance: 'No attendance taken yet',
  turnaround: 'Days to review',
  turnaroundNote: 'Median, last 30 days',
  noReviews: 'No reviews signed off yet',
  weeksTitle: 'Records submitted, week by week',
  weeksTable: 'Show as a table',
  weekOf: 'Week of',
  records: 'records',
  byBatchTitle: 'Attendance by batch',
  byBatchEmpty: 'No attendance taken in the last 30 days.',
  byBatchLead: 'Lowest first.',
  moreBatches: (n: number) => (n === 1 ? 'and 1 more batch' : `and ${n} more batches`),
  dishesTitle: 'Done most, last 90 days (dishes and activities)',
  dishesEmpty: 'No records in the last 90 days.',
  attentionTitle: 'Needs a word',
  attentionNone: 'Nothing needs a word right now.',
  overdue: (n: number) =>
    n === 1
      ? '1 record waiting more than 7 days for review'
      : `${n} records waiting more than 7 days for review`,
  inviteProblems: (n: number) =>
    n === 1 ? '1 invite email did not get through' : `${n} invite emails did not get through`,
  lowAttendance: (name: string, batch: string, rate: string, sessions: number) =>
    `${name} (${batch}): ${rate} of ${sessions} sessions`,
  openReviews: 'Open reviews',
  openPeople: 'Open people',
  openSessions: 'Open sessions',
  moreStudents: (n: number) =>
    n === 1 ? 'and 1 more student under 75%' : `and ${n} more students under 75%`,
};
