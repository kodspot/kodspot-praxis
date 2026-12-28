// Strings of the journal screen (J8). DESIGN_SYSTEM.md section 10.
export const j = {
  title: 'My journal',
  lead: 'Choose your records and a design. Your printed journal is made in the background, and you can download it here.',
  records: 'Records',
  all: 'Choose as many as fit',
  none: 'Clear',
  chosen: (n: number) => (n === 1 ? '1 record chosen' : `${n} records chosen`),
  limit: (records: number, photos: number) =>
    `up to ${records} records and ${photos} photos in one journal`,
  sheet: (n: number, dish: string) => `Sheet ${n} · ${dish}`,
  photos: (n: number) => (n === 1 ? '1 photo' : `${n} photos`),
  reviewed: 'Reviewed',
  design: 'Design',
  designs: {
    mise: { name: 'Mise', lead: 'Calm and classic: serif type and a warm accent.' },
    pass: { name: 'Pass', lead: 'Bold and direct: dark headings, clean type.' },
    glasshouse: { name: 'Glasshouse', lead: 'Light and open: soft panels, a teal accent.' },
  },
  preview: (name: string) => `A page in the ${name} design`,
  make: 'Make my journal',
  loading: 'Loading your records',
  unreachable: 'Your records could not be loaded.',
  noPermission: 'The journal is for students, for their own records.',
  emptyTitle: 'No records to print yet',
  empty: 'Records you have submitted appear here.',
  pick: 'Choose at least one record.',
  history: 'Your journals',
  historyEmpty: 'Journals you make appear here, ready to download for 30 days.',
  status: {
    queued: 'Waiting to be made',
    rendering: 'Being made…',
    ready: 'Ready',
    failed: 'Could not be made',
    expired: 'Expired',
  },
  details: (records: number, pages: number | null, mb: string | null) =>
    [`${records} records`, pages ? `${pages} pages` : '', mb ? `${mb} MB` : '']
      .filter(Boolean)
      .join(' · '),
  until: (when: string) => `Kept until ${when}`,
  download: 'Download',
  again: 'Make it again',
  made: (when: string) => `Made ${when}`,
} as const;
