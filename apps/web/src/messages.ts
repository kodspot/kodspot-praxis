// Every user-facing string of the real screens (DESIGN_SYSTEM.md section 10). A typed object, so a
// wrong key is a compile error. When a second language is needed this moves to a message-catalogue
// library; the keys stay.
export const t = {
  app: {
    loading: 'Opening Praxis',
    offline: 'You are offline. Your work is saved on this phone.',
    sending: 'Sending what waited on this phone…',
    waiting: (changes: number, photos: number) =>
      [
        changes ? (changes === 1 ? '1 change' : `${changes} changes`) : '',
        photos ? (photos === 1 ? '1 photo' : `${photos} photos`) : '',
      ]
        .filter(Boolean)
        .join(', '),
    removed: (sheets: number) =>
      sheets === 1
        ? 'A sheet you wrote on was taken off by your professor. What you wrote is kept on this phone.'
        : `${sheets} sheets you wrote on were taken off by your professor. What you wrote is kept on this phone.`,
    openRemoved: 'Read it',
    notSent: (sheets: number) =>
      sheets === 1
        ? '1 sheet was not submitted. Open it to see why.'
        : `${sheets} sheets were not submitted. Open them to see why.`,
    unknownHost: 'There is no college at this address.',
    unreachable: 'Praxis could not be reached.',
    offlineStart:
      'You are offline. Connect once to sign in; after that, Praxis opens without a network.',
    offlineAction: 'You are offline. Connect to the internet, then try again.',
    newRelease: 'A new version of the app is ready.',
    update: 'Update now',
    demoMark: 'Demo',
    retry: 'Try again',
    poweredBy: 'Powered by KodSpot',
  },
  signIn: {
    title: 'Sign in',
    lead: 'Use the email your college gave you.',
    email: 'Email',
    password: 'Password',
    submit: 'Sign in',
    passkey: 'Sign in with a passkey',
    or: 'or',
    failed: 'That email and password do not match.',
    paused: 'Too many failed sign-ins. Try again in 15 minutes.',
    inactive: 'This account is not active. Contact your college.',
    expired: 'This one-time password has expired. Ask your college for a new one.',
    passkeyFailed: 'The passkey did not work. Try again or use your password.',
    codeTitle: 'Enter your code',
    codeLead: 'Open your authenticator app and type the 6-digit code for Praxis.',
    code: 'Code',
    codeFailed: 'That code is not right. Codes change every 30 seconds.',
    codesPaused: 'Too many wrong codes. Try again in 15 minutes.',
    codeUsed: 'That code was just used. Use the next code from your app.',
    busy: 'Too many tries from your network just now. Wait a moment, then try again.',
    again: 'This sign-in timed out. Enter your email and password again.',
    useBackup: 'Lost your phone? Use a backup code',
    backupCode: 'Backup code',
    backupSubmit: 'Use this code',
    backupFailed: 'That backup code is not right, or it was already used.',
    forgot: 'Forgot your password?',
    captcha: 'The security check did not pass. Wait for it to finish, then try again.',
    captchaFailed:
      'The security check could not load. Check your connection, then reload the page.',
  },
  password: {
    title: 'Choose your password',
    lead: 'Pick a new password before you start. Use at least 12 characters; a short sentence works well.',
    current: 'Current password',
    next: 'New password',
    repeat: 'New password again',
    submit: 'Save password',
    mismatch: 'The two new passwords are not the same.',
    tooShort: 'Use at least 12 characters.',
    breached: 'This password appears in known data breaches. Choose another.',
    same: 'Choose a password different from the current one.',
    failed: 'The password could not be changed. Check your current password.',
  },
  security: {
    stepUpTitle: 'Confirm it is you',
    stepUpLead: 'Use your passkey, or the code from your authenticator app, to continue.',
    stepUp: 'Confirm with passkey',
    stepUpCode: 'Or type the code from your authenticator app',
  },
  nav: {
    today: 'Today',
    // Staff's first page is figures and photos; a student's is today's practical (16 Dec 2026).
    dashboard: 'Dashboard',
    app: 'the app',
    myRecords: 'My records',
    more: 'More',
    account: 'Your account',
    backTo: (place: string) => `Back to ${place}`,
    people: 'People',
    academic: 'Academic',
    catalogue: 'Catalogue',
    stores: 'Stores',
    functions: 'Banquet orders',
    sessions: 'Sessions',
    privacy: 'Privacy',
    profile: 'Profile',
    security: 'Security',
    design: 'Design',
    appearance: 'Appearance',
    reviews: 'Reviews',
    inbox: (unread: number) => (unread > 0 ? `Inbox (${unread})` : 'Inbox'),
    settings: 'Settings',
    journal: 'Journal',
    attendance: 'Attendance',
    announcements: 'Announcements',
    rights: 'Rights requests',
  },
  install: {
    region: 'Install the app',
    title: (app: string) => `Install ${app} on this device`,
    lead: 'It opens like any other app, from your Home Screen or desktop, and keeps working when the network drops.',
    install: 'Install',
    notNow: 'Not now',
    iosTitle: (app: string) => `Add ${app} to your Home Screen`,
    iosSteps: [
      'Tap the Share button (the square with an arrow; on newer iPhones it may be under the ⋯ button).',
      'Choose “Add to Home Screen”.',
      'Tap Add, then open the app from your Home Screen.',
    ],
    gotIt: 'Got it',
    menu: 'Install the app',
  },
  home: {
    storesTitle: 'Stores',
    storesLead: 'What is in stock, what came in and what the practicals used.',
    storesLow: (n: number) =>
      n === 0
        ? 'Nothing is below its minimum.'
        : n === 1
          ? '1 ingredient is below its minimum.'
          : `${n} ingredients are below their minimum.`,
    openStores: 'Open Stores',
    functionsTitle: 'Banquet orders',
    functionsNone: 'No banquet order is coming.',
    functionsNext: (what: string, on: string) => `Next: ${what}, ${on}.`,
    functionsWaiting: (n: number) =>
      `${n} ${n === 1 ? 'banquet order waits' : 'banquet orders wait'} for your permission.`,
    openFunctions: 'Open banquet orders',
    greeting: (name: string) => `Good to see you, ${name.split(' ')[0] ?? name}`,
    lead: 'Your lab journal lives here: today’s lab, your records and your chef’s feedback.',
    principalLead: 'Set up your college: its programmes and batches, then its people.',
    professorLead: 'Today’s labs for your batches, and the records waiting for your review.',
    staffLead: 'What is yours to do shows here and in your inbox.',
    peopleTitle: 'People',
    peopleLead:
      'Add students and professors one by one, or import a whole class from a spreadsheet.',
    addPeople: 'Add people',
    importList: 'Import a list',
    academicTitle: 'Programmes and batches',
    academicLead: 'Programmes, batches, semesters and subjects, and who teaches which batch.',
    openAcademic: 'Open',
    noLabTitle: 'No lab today',
    noLab:
      'Your professor plans labs here. When one is set for your batch, it appears on this page.',
    security: 'Account security',
    signOut: 'Sign out',
    devUi: 'Design preview',
  },
  photos: {
    title: 'Latest from the kitchens',
    loading: 'Loading the latest photos',
    unreachable: 'The latest photos could not be loaded.',
    empty: 'No dish photos yet. They appear here as students add them to their sheets.',
    today: 'Today',
  },
  signOut: {
    title: 'Work is still on this phone',
    lead: 'Some changes or photos have not reached Praxis yet, or were turned down and are kept for you to read. Signing out deletes them from this phone.',
    stay: 'Stay signed in',
    anyway: 'Sign out and delete them',
    failed: 'You are still signed in: Praxis could not be reached. Try again.',
  },
} as const;
