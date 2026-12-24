// Functions, Phase 23d and 23e: the words for closing a function, a person's record of
// functions, the register and the reports.
const STATUS: Record<string, string> = {
  draft: 'Draft',
  awaiting: 'Waiting for the principal',
  permitted: 'Permitted',
  refused: 'Not permitted',
  withdrawn: 'Permission withdrawn',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const fr = {
  status: (key: string) => STATUS[key] ?? key,
  close: {
    tab: 'Complete',
    lead: 'When the function is over, say for each person on the team whether they worked or did not come. What you confirm goes into each person’s own record of functions. It is not attendance, and counts towards no percentage.',
    notYet: 'A function is completed once the principal has permitted it and its day has come.',
    done: 'This function is completed. You can correct what was said below.',
    over: 'This function is over.',
    noTeam: 'No one was put on this function’s team.',
    worked: 'Worked',
    absent: 'Did not come',
    notSaid: 'Not said yet',
    outcomeOf: (name: string) => `Did ${name} work?`,
    hoursOf: (name: string) => `Hours of ${name}`,
    rest: 'Mark the rest as worked',
    guests: 'Guests who came',
    left: (n: number) => `${n} ${n === 1 ? 'person is' : 'people are'} not said yet.`,
    complete: 'Complete the function',
    correct: 'Save the correction',
    badNumber: 'Write a number.',
  },
  log: {
    title: 'Functions',
    lead: 'Work at the college’s functions, confirmed by the staff in charge.',
    none: 'No work at a function has been confirmed yet.',
    total: (n: number, hours: number) =>
      `${n} ${n === 1 ? 'function' : 'functions'}, ${hours} ${hours === 1 ? 'hour' : 'hours'}.`,
    row: (duty: string, hours: number) => `${duty} · ${hours} ${hours === 1 ? 'hour' : 'hours'}`,
    by: (name: string) => `Confirmed by ${name}`,
    print: 'Download the record',
    file: 'record-of-functions.pdf',
    notSaved: 'The record could not be made. Try again.',
    loading: 'Loading the functions',
  },
  period: {
    from: 'From',
    to: 'To',
    thisMonth: 'This month',
    lastMonth: 'Last month',
    today: 'Today',
    invalid: 'Give both dates, the first no later than the second.',
  },
  register: {
    tab: 'Register',
    lead: 'Every function of the period, whatever became of it.',
    none: 'No function was held in this period.',
    loading: 'Loading the register',
    paper: 'Print the register',
    excel: 'Export to Excel',
    prospectuses: 'Print the prospectuses',
    notSaved: 'The paper could not be made. Try again.',
    columns: [
      'No.',
      'Date',
      'Time',
      'Function',
      'Booking party',
      'Venue',
      'Guests',
      'Price per head (₹)',
      'In charge',
      'Status',
      'Version',
      'Signed version',
      'Team',
      'Worked',
    ],
    count: (n: number, done: number) =>
      `${n} ${n === 1 ? 'function' : 'functions'}, ${done} completed.`,
    about: (pax: number) => `about ${pax}`,
    version: (latest: number | null, signed: number | null) =>
      latest === null
        ? 'Not issued'
        : signed === latest
          ? `Version ${latest}, signed`
          : signed === null
            ? `Version ${latest}, not signed`
            : `Version ${latest}; version ${signed} signed`,
    file: (from: string, to: string) => `register-of-functions-${from}-to-${to}`,
    prospectusFile: (from: string, to: string) => `prospectuses-${from}-to-${to}.pdf`,
  },
  reports: {
    tab: 'Reports',
    lead: 'What each person did at the functions completed in the period: work confirmed by the staff in charge.',
    none: 'No function was completed in this period.',
    loading: 'Loading the report',
    paper: 'Print the report',
    excel: 'Export to Excel',
    staff: 'Staff',
    students: 'Students',
    columns: [
      'Name',
      'URN',
      'Batch',
      'Functions worked',
      'Hours',
      'Duties',
      'Did not come',
      'In charge of',
    ],
    line: (worked: number, hours: number) =>
      `${worked} ${worked === 1 ? 'function' : 'functions'} · ${hours} ${hours === 1 ? 'hour' : 'hours'}`,
    absent: (n: number) => `Did not come: ${n}`,
    inCharge: (n: number) => `In charge of ${n}`,
    file: (from: string, to: string) => `work-at-functions-${from}-to-${to}`,
  },
  stores: {
    title: 'Functions to come',
    lead: 'The permitted functions of the next two weeks, and about what their menus need. An estimate.',
    guests: (pax: number | null) => (pax === null ? '' : `${pax} guests`),
    notEstimated: (names: string) => `Not estimated: ${names}.`,
  },
};
