// Words for lab sessions (J3). Kept apart from messages.ts so they load with the sessions screen.

export const s = {
  title: 'Sessions',
  lead: 'Plan labs for your batches. Students see a lab on their home screen on its day.',
  noPermission: 'Sessions are planned by professors and the principal.',
  loading: 'Loading sessions',
  unreachable: 'Sessions could not be loaded.',
  upcoming: 'Coming up',
  past: 'Past',
  plan: 'Plan a session',
  emptyTitle: 'Nothing planned yet',
  empty: 'Plan a lab for a batch you teach, or copy a past one.',
  pastEmptyTitle: 'No past sessions',
  pastEmpty: 'Sessions appear here once their day has passed.',
  kinds: { kitchen_lab: 'Kitchen lab', outside_activity: 'Outside activity' },
  today: 'Today',
  more: 'Show more',
  form: {
    hours: (n: number) => (n === 1 ? '1 hour' : `${n} hours`),
    dish: (n: number) => `Dish ${n}`,
    addDish: 'Add a dish',
    removeDish: 'Remove',
    archived: 'archived',
    save: 'Save',
    saved: 'Saved.',
  },
  /** A practical students do not see yet (Phase 15d). */
  states: { draft: 'Draft', scheduled: 'Scheduled', published: 'Published' } as Record<
    string,
    string
  >,
  window: {
    openUntil: (when: string) => `Photos are accepted until ${when}.`,
    closedAt: (when: string) => `Photos stopped being accepted at ${when}.`,
    forHowLong: 'Open photo uploads for',
    open: 'Open uploads',
  },
  /** The college's labs and their screens (Phase 15d/15g). */
  labs: {
    title: 'Labs',
    lead: 'The kitchens and labs where practicals are held. Print each lab’s attendance poster once and put it up in the lab: students scan it with their phones and are marked for the practical held there at that time. A screen in the lab is optional: it shows a code that changes every few seconds instead.',
    loading: 'Loading the labs',
    unreachable: 'The labs could not be loaded.',
    empty: 'No labs yet. Add the first below.',
    archived: 'archived',
    archivedNote: 'This lab is archived: its screens show nothing until it is restored.',
    newName: 'A new lab',
    add: 'Add lab',
    archive: 'Archive',
    restore: 'Restore',
    archiveOf: (lab: string) => `Archive ${lab}`,
    restoreOf: (lab: string) => `Restore ${lab}`,
    screens: 'Screens',
    poster: 'Print poster',
    posterOf: (lab: string) => `Print poster of ${lab}`,
    posterNotSaved: 'The poster could not be made. Try again in a moment.',
    replace: 'Replace poster',
    replaceOf: (lab: string) => `Replace poster of ${lab}`,
    replaceTitle: (lab: string) => `Replace the poster of ${lab}?`,
    replaceLead:
      'Only if the poster is lost or someone misuses it: the printed one stops working at once, and you print the new one and put it up.',
    replaceAction: 'Replace and stop the old one',
    replaced: (lab: string) => `The poster of ${lab} is replaced. Print the new one now.`,
    cancel: 'Cancel',
    screensOf: (lab: string) => `Screens of ${lab}`,
    screensLead:
      'A screen is paired once with a code and then shows only this lab’s attendance code and head count. Switch it off if the device is lost or replaced.',
    noScreens: 'No screens yet.',
    screenName: 'Name of the screen (for you)',
    addScreen: 'Add a screen',
    codeLead: (url: string) => `On the lab’s device, open ${url} and type this code:`,
    codeUntil: (when: string) => `It works once, until ${when}.`,
    waiting: (when: string) => `Waiting for its code (until ${when})`,
    expired: 'Its code expired before it was used. Switch it off and add it again.',
    seen: (when: string) => (when ? `Paired · last seen ${when}` : 'Paired'),
    off: 'Switched off',
    switchOff: 'Switch off',
    switchOffOf: (name: string) => `Switch off ${name}`,
  },
  /** The principal's setting for picking dishes (Phase 15e). */
  picking: {
    title: 'Practicals',
    minutes: 'Students pick dishes until (minutes after the start)',
    hint: 'From when a practical is published until this long after it starts. After that, the professor puts a student on a dish. 0: picking never closes.',
    loading: 'Loading the practical settings',
    unreachable: 'The practical settings could not be loaded.',
  },
  syllabus: {
    open: 'Syllabus dishes',
    title: (subject: string) => `${subject}: syllabus dishes`,
    lead: 'Students pick from these when a session lets them choose another dish.',
    empty: 'No dishes yet.',
    loading: 'Loading the syllabus',
    unreachable: 'The syllabus could not be loaded.',
  },
  home: {
    title: 'Today',
    staffEmptyTitle: 'No session today',
    staffEmpty: 'Sessions you plan for your batches appear here on their day.',
    openSessions: 'Open sessions',
    live: 'Live view',
    noMenu: 'No menu',
  },
} as const;

/** A session's name: its subject, or else its kind. */
export const sessionTitle = (session: { subjectName: string | null; kind: keyof typeof s.kinds }) =>
  session.subjectName ?? s.kinds[session.kind];
