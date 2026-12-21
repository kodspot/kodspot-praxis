// Words for the stores (Phase 21): the principal's set-up card now, the Stores screen with 21c.
export const st = {
  card: {
    title: 'Stores',
    lead: 'Where your college keeps its ingredients. Turn it on to track what comes in and what the practicals use.',
    enabled: 'Use Stores',
    enabledHint:
      'Praxis makes a “Main store” for you. Add more only if your college keeps stock in more than one place.',
    loading: 'Loading the stores…',
    unreachable: 'The stores could not be loaded.',
    main: 'Main store',
    mainHint: 'Used by every lab that has no store of its own.',
    archived: 'Archived',
    managedBy: (names: string[]) =>
      names.length === 0 ? 'Managed by you' : `Managed by ${names.join(', ')}`,
    labsOf: (names: string[]) => (names.length === 0 ? '' : `Labs: ${names.join(', ')}`),
    setUp: 'Set up',
    setUpOf: (name: string) => `Set up ${name}`,
    newName: 'New store’s name',
    add: 'Add store',
    sheetLead: 'Its name, who keeps it, and which labs take their ingredients from it.',
    name: 'Name',
    managers: 'Who manages it',
    managersLead:
      'You manage every store. Add a Stores Manager on the People page, then give them a store here.',
    noCandidates: 'There is no Stores Manager yet. Add one on the People page.',
    noLonger: (name: string) => `${name} (can no longer keep stores: turn off to take them off)`,
    labs: 'Labs that use it',
    labsLead: 'A lab uses one store. A lab you do not give to a store uses the main store.',
    noLabs: 'Your college has no labs yet.',
    usesOther: (store: string) => `now ${store}`,
    save: 'Save',
    saved: (name: string) => `${name} is saved.`,
    archive: 'Archive this store',
    restore: 'Bring this store back',
    archiveNote: 'Its labs go back to the main store. What it recorded is kept.',
    cancel: 'Cancel',
  },
};
