// Strings of the announcements screen and the inbox's notification settings (J10). DESIGN_SYSTEM.md
// section 10.
export const an = {
  list: {
    title: 'Announcements',
    lead: 'Tell everyone, one role or one batch. It reaches their inbox, and their phone if they turned notifications on.',
    loading: 'Loading announcements',
    unreachable: 'Announcements could not be loaded.',
    noPermission: 'Announcements are published by the principal.',
    emptyTitle: 'Nothing published yet',
    empty: 'Your first announcement will show here, with who has read it.',
    write: 'New announcement',
    readCount: (read: number, all: number) => `Read by ${read} of ${all}`,
    to: (audience: string) => `To ${audience}`,
    everyone: 'everyone',
    capped: 'Showing the newest 100 announcements.',
  },
  compose: {
    title: 'New announcement',
    heading: 'Title',
    body: 'Message',
    bodyHint: 'Up to 2,000 characters. Only the title shows in a phone notification.',
    audience: 'Send to',
    everyone: 'Everyone',
    role: 'Everyone with a role',
    batch: 'One batch',
    pickRole: 'Role',
    pickBatch: 'Batch',
    noBatches: 'There are no active batches.',
    publish: 'Publish',
    published: (count: number) =>
      count === 1 ? 'Published to 1 person.' : `Published to ${count} people.`,
  },
  detail: {
    loading: 'Loading the announcement',
    notFound: 'There is no such announcement.',
    back: 'All announcements',
    readers: 'Who has read it',
    noReaders: 'No one was in this audience.',
    readAt: (when: string) => `Read ${when}`,
    notRead: 'Not read yet',
  },
  push: {
    title: 'Notifications on this phone',
    off: 'Get a notification when the college posts an announcement. Your phone asks you once.',
    turnOn: 'Turn on notifications',
    on: 'Notifications are on for this phone.',
    turnOff: 'Turn off',
    blocked:
      'Notifications are blocked for this site in your browser settings. Announcements still arrive here.',
    unsupported: 'This browser cannot show notifications. Announcements still arrive here.',
    installFirst:
      'On an iPhone, notifications work in the installed app. Tap Share, then Add to Home Screen, then open the app from your Home Screen and come back here.',
    notSetUp: 'Notifications are not set up for this college yet. Announcements still arrive here.',
    install: 'Install the app',
    failed: 'Notifications could not be turned on. Try again.',
  },
} as const;
