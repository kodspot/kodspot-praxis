// Functions (Phase 23a): the words of its screens.
const STATUS: Record<string, string> = {
  draft: 'Draft',
  awaiting: 'Waiting for the principal',
  permitted: 'Permitted',
  refused: 'Not permitted',
  withdrawn: 'Permission withdrawn',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const fn = {
  status: (key: string) => STATUS[key] ?? key,
  changeWaiting: 'Change waiting for the principal',
  list: {
    title: 'Functions',
    lead: 'The lunches, meetings and parties your college caters.',
    add: 'New function',
    setup: 'Setup',
    coming: 'Coming',
    past: 'Past',
    noDate: 'No date yet',
    capped: 'Only the nearest 300 are shown here.',
    loading: 'Loading the functions',
    unreachable: 'The functions could not be loaded.',
    noPermission: 'You do not have permission to see functions.',
    offTitle: 'Functions are not in use',
    off: 'The principal turns Functions on in Settings.',
    emptyTitle: 'No function here yet',
    empty: 'A function you plan shows here, by its day.',
    emptyTeam: 'A function you are put on will show here.',
    guests: (min: number | null, max: number | null) =>
      max === null ? '' : min !== null && min !== max ? `${min} to ${max} guests` : `${max} guests`,
    inCharge: (name: string) => `In charge: ${name}`,
  },
  setup: {
    title: 'Functions setup',
    back: 'Back to functions',
    numberTitle: 'Prospectus number',
    numberLead:
      'What every prospectus number starts with, as on your printed form. The year and a running number follow.',
    prefix: 'Starts with',
    example: (number: string) => `The first function of the year is numbered ${number}.`,
    principalOnly: 'Only the principal changes this.',
    save: 'Save',
    saved: 'Saved.',
    whoTitle: 'Who plans functions',
    who: 'The principal, and each professor the principal allows: People → the professor → Extra permissions → Plan functions. A chef who is not a professor is added on the People page with the role Chef.',
  },
  form: {
    newTitle: 'New function',
    back: 'Back to functions',
    party: 'Booking party',
    partyName: 'Name of the booking party',
    billTo: 'Name and address the bill goes to',
    bookedBy: 'Booked by',
    mobile: 'Mobile number of the person who booked',
    idCopy: 'ID copy collected',
    idCopyHint: 'Tick it when you have the copy on paper. The copy itself is never kept here.',
    paymentMode: 'Mode of payment',
    price: 'Price of the menu per head (₹)',
    when: 'When and where',
    nature: 'Nature of the function',
    natureHint: 'Meeting, lunch, birthday party: in your own words.',
    heldOn: 'Date of the function',
    start: 'Starts',
    end: 'Ends',
    bookedOn: 'Booking date',
    lab: 'Venue',
    elsewhere: 'Another place (write it below)',
    venue: 'Venue in words',
    guests: 'Guests and service',
    paxMin: 'Guests, at least',
    paxMax: 'Guests, at most',
    seating: 'Seating plan',
    service: 'Type of service',
    vips: 'VIPs for the event',
    menu: 'Menu',
    menuHint: 'One dish a line, in the order it is served.',
    arrangements: 'Arrangements',
    special: 'Special arrangements',
    entrance: 'Entrance and exit',
    visitorBook: 'Visitor book',
    flowers: 'Flower arrangements',
    others: 'Any others',
    note: 'Note',
    inCharge: 'In charge',
    save: 'Save',
    create: 'Save as a draft',
    clashTitle: 'The lab is booked at that time',
    bookAnyway: 'Book anyway',
    notSaved: 'You have changes that are not saved.',
    badNumber: 'Write a number.',
  },
  detail: {
    loading: 'Loading the function',
    notFound: 'There is no such function.',
    missing: (what: string) => `Before it goes to the principal, add ${what}.`,
    send: 'Send to the principal',
    sendAgain: 'Send to the principal again',
    sendAnyway: 'Send anyway',
    permit: 'Permit',
    refuse: 'Do not permit',
    withdraw: 'Withdraw the permission',
    cancel: 'Cancel the function',
    copy: 'Copy as a new function',
    reason: 'Reason',
    reasonHint: 'The planner reads this on the function. Do not name the customer in it.',
    confirm: 'Confirm',
    refuseChangeHint:
      'This function was permitted before. Not permitting the change ends that permission too.',
    withdrawHint: 'The planner is told at once, and no one may work from it as permitted any more.',
    cancelHint: 'A cancelled function stays in the record. It cannot be opened again.',
    explain: (status: string, changeWaiting: boolean): string =>
      changeWaiting
        ? 'It was permitted, and then changed. It stands as it was permitted until the principal decides on the change.'
        : status === 'draft'
          ? 'Only those who plan functions see it. Send it to the principal when it is ready.'
          : status === 'awaiting'
            ? 'The principal has been asked. You can keep planning meanwhile.'
            : status === 'permitted'
              ? 'The principal has permitted it. A change to the date, time, venue, price, kind of function or more guests goes back to the principal.'
              : status === 'refused'
                ? 'The principal did not permit it. Change it and send it again.'
                : status === 'withdrawn'
                  ? 'The principal has withdrawn the permission: it is not permitted. Do not go on with it until it is permitted again.'
                  : status === 'cancelled'
                    ? 'It was cancelled and is kept for the record.'
                    : 'It is over.',
    permittedBy: (name: string | null, at: string) =>
      name ? `Permitted by ${name}, ${at}.` : `Permitted ${at}.`,
    changed: (terms: string) => `Changed since it was permitted: ${terms}.`,
    history: 'History',
    step: (from: string | null, to: string) => (from ? `${from} → ${to}` : to),
    by: (name: string | null) => (name ? ` · ${name}` : ''),
  },
  card: {
    title: 'Functions',
    lead: 'Lunches, meetings and parties the college caters: planned by the professors you allow, permitted by you.',
    enabled: 'Use Functions',
    enabledHint:
      'On, Functions shows in the menu for you and for those you allow. Its own setup is inside Functions.',
    loading: 'Loading',
    unreachable: 'This setting could not be loaded.',
  },
};
