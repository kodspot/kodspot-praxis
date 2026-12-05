// Words for the audit log screen. Their own file, so they load with that screen only.
export const au = {
  title: 'Audit log',
  lead: 'Every change made in your college, newest first: who, what and when. Nothing here can be edited.',
  open: 'Open the audit log',
  openLead: 'Who changed what, and a check that no entry has been altered.',
  filter: 'Action starts with',
  filterHint: 'For example person. or rights.status',
  loading: 'Loading the audit log',
  unreachable: 'The audit log could not be loaded.',
  noPermission: 'Only the principal reads the audit log.',
  emptyTitle: 'No entries',
  empty: 'Nothing matches.',
  more: 'Older entries',
  system: 'Praxis (a nightly job)',
  platform: 'KodSpot support',
  details: 'Details',
  check: 'Check that no entry was altered',
  intact: (n: number) => `All ${n.toLocaleString('en-IN')} entries are as they were written.`,
  broken: (seq: number) =>
    `Entry ${seq} is not as it was written. Tell KodSpot at once: someone with access to the database changed it.`,
};
