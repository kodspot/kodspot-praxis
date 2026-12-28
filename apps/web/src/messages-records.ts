// Words for the record editor (J4) and the ingredient request queue. Loaded with those screens.

export const r = {
  loading: 'Opening the record',
  unreachable: 'The record could not be opened.',
  notFound: 'There is no such record, or it is not yours to see.',
  sheet: (n: number) => `Sheet ${n}`,
  readOnly: 'You can read this record. Only its student changes it.',
  submitted: 'This record is submitted and can no longer be changed.',
  header: 'Sheet details',
  date: 'Date',
  pax: 'Pax',
  fewer: 'Fewer people',
  more: 'More people',
  paxHint: (base: number) =>
    `The dish is written for ${base}. Changing pax rescales every line you have not changed by hand.`,
  time: 'Cooking time (minutes)',
  temperature: 'Temperature (°C)',
  yield: 'Yield (portions)',
  portion: 'Portion size',
  portionUnit: 'Portion unit',
  none: 'None',
  lines: 'Ingredients',
  noLines: 'No ingredients yet. Add the first one.',
  /** An activity's sheet (ADR-0028): what it asks for, in its own words. */
  activity: {
    lines: 'Materials used',
    noLines: 'No materials listed. Add any you used, or leave it empty.',
    material: 'Material',
    add: 'Add a material',
    covers: 'Covers',
    coversHint: (base: number) =>
      `The activity is written for ${base} ${base === 1 ? 'cover' : 'covers'}. Change the covers and the materials follow.`,
    method: 'Procedure followed',
    reference: 'Standard procedure',
    notes: 'Observations',
    /** The material rows' own words, in place of the ingredient ones (16f acceptance). */
    table: {
      rowLabel: (n: number) => `Material ${n}:`,
      editTitle: (n: number) => `Material ${n}`,
      newTitle: 'New material',
      nameNeeded: 'Name the material.',
      unnamed: 'Unnamed material',
      discardAsk: 'Your changes to this material are not saved. Leave them?',
    },
  },
  ingredient: (n: number) => `Ingredient ${n}`,
  ingredientHint: 'Pick from the list, or type a new one to request it.',
  quantity: 'Quantity',
  unit: 'Unit',
  noUnit: 'No unit',
  mise: 'Mise en place',
  manual: 'Changed by you: pax changes leave it alone',
  requested: 'Requested: waiting for the catalogue',
  rejected: 'Not added to the catalogue: pick another ingredient',
  remove: (n: number) => `Remove ingredient ${n}`,
  add: 'Add an ingredient',
  method: 'Method',
  methodHint: 'The steps, in your own words.',
  /** The college's standard method beside the student's own (Phase 15c). */
  reference: {
    title: 'Reference method',
    start: 'Start from the reference method',
    replaceAsk: 'Replace what you have written with the reference method?',
    replace: 'Replace my text',
    keep: 'Keep mine',
  },
  notes: 'Additional note',
  save: {
    saved: 'Saved',
    saving: 'Saving…',
    waiting: 'Not saved yet',
    offline: 'No connection: saved on this phone, and sent when you are back online.',
    conflict:
      'This record was also changed on another device. Your latest text is kept; the other is under Earlier versions, below.',
    failed: 'Not saved.',
    retry: 'Try again',
    check: 'Fix the highlighted ingredient to save the ingredient table.',
    leaveTitle: 'Leave without saving?',
    leave: 'Some changes could not be saved yet. If you leave now, they are lost.',
    stay: 'Stay and keep editing',
    leaveAnyway: 'Leave',
    held: 'Fix the highlighted field; everything else is saved.',
  },
  limits: {
    time: 'A whole number of minutes, up to 1440.',
    temperature: 'A whole number from -40 to 400.',
    yield: 'A whole number up to 5000.',
    portion: 'From 0.01 to 99999.',
    portionPair: 'Give the portion size and its unit together.',
    date: 'A date between 2000 and 2100.',
    quantity: 'From 0.001 to 999999.',
    unit: 'Choose the unit for this quantity.',
  },
  full: 'A record holds up to 200 ingredients.',
  /** Costing (Phase 15b): the student's own rates; no formula beyond the sum until the college gives one. */
  costing: {
    title: 'Cost of the ingredients',
    total: 'Ingredient cost',
    perPortion: (pax: number) => `Per portion (÷ ${pax} pax)`,
    incomplete: (names: string[]) =>
      `Not complete: ${names.length === 1 ? 'one ingredient has' : `${names.length} ingredients have`} no usable rate (${names.slice(0, 3).join(', ')}${names.length > 3 ? `, and ${names.length - 3} more` : ''}).`,
    complete: (unpriced: number) =>
      unpriced === 0
        ? 'Every ingredient is costed.'
        : `Every ingredient is costed; ${unpriced === 1 ? 'one needs' : `${unpriced} need`} no price.`,
    amount: 'Amount',
    noPrice: 'No price',
    noRate: 'No rate',
    mismatch: 'Rate unit?',
    noQuantity: '–',
    rate: 'Rate',
    price: 'Price (₹)',
    forPack: 'For',
    packUnit: 'Pack unit',
    per: 'for',
    source: 'Where the rate is from',
    sources: {
      college: 'College rate',
      blinkit: 'Blinkit',
      market: 'Local market',
      shop: 'Local shop',
      other: 'Other',
    } as Record<string, string>,
    useCollege: (rate: string) => `Use the college rate: ${rate}`,
    unpriced: 'No price needed (to taste, or not bought for this dish)',
    working: (used: string, pack: string, price: string) => `${used} ÷ ${pack} × ${price}`,
    why: {
      costed: '',
      unpriced: 'Not costed: no price needed.',
      no_rate: 'Add a rate to cost this ingredient.',
      no_quantity: 'Give a quantity to cost this ingredient.',
      unit_mismatch: 'The rate is in a unit of another kind (say, per piece for grams).',
      too_much: 'This line would cost more than ₹1 crore: check the quantity and the rate.',
    },
    priceNeeded: 'An amount in rupees, like 95 or 95.50, up to ₹10,00,000.',
    tooMuch: 'This line would cost more than ₹1 crore: check the quantity and the rate.',
    tooMuchShort: 'Over ₹1 crore?',
    submitWarning: (n: number) =>
      `${n === 1 ? 'One ingredient has' : `${n} ingredients have`} no usable rate, so the cost is not complete. You can still submit.`,
  },
  /** The ingredient table and its editor (Kishan, 13 Dec 2026). */
  table: {
    ingredient: 'Ingredient',
    state: 'Saved?',
    saved: 'Saved',
    saving: 'Saving…',
    waiting: 'Not saved yet',
    offline: 'On this phone, not sent yet',
    failed: 'Not saved',
    problem: 'Not saved: fix it',
    noQuantity: 'No quantity',
    unnamed: 'Unnamed ingredient',
    suggested: (quantity: string) => `Changed by you · suggested ${quantity}`,
    /** Read before each row's number: the row's name is its own text (WCAG 2.5.3). */
    rowLabel: (n: number) => `Ingredient ${n}:`,
    suggestedFor: (pax: number, quantity: string) => `Suggested for ${pax} pax: ${quantity}`,
    usingSuggested: (pax: number) =>
      `Uses the suggested quantity, which follows the pax (${pax} now).`,
    useSuggested: 'Use suggested',
    editTitle: (n: number) => `Ingredient ${n}`,
    newTitle: 'New ingredient',
    nameNeeded: 'Name the ingredient.',
    save: 'Save',
    cancel: 'Cancel',
    up: 'Move up',
    down: 'Move down',
    removeShort: 'Remove',
    removeAsk: (name: string) => `Remove ${name} from this sheet?`,
    removeYes: 'Remove',
    keep: 'Keep it',
    discardAsk: 'Your changes to this ingredient are not saved. Leave them?',
    discard: 'Leave them',
    keepEditing: 'Keep editing',
  },
  photos: {
    title: 'Photos',
    add: 'Add a photo',
    adding: 'Adding…',
    count: (n: number) => (n === 1 ? '1 photo' : `${n} photos`),
    name: (n: number) => `Photo ${n}`,
    remove: (name: string) => `Remove ${name.toLowerCase()}`,
    credit: 'Courtesy credit (optional)',
    creditHint: 'Shown with the next photo you add, for example who plated it.',
    waiting: 'Waiting to upload',
    tooLarge: 'This photo is over 25 MB. Take it again at a lower size, or choose another.',
    phoneFull:
      'This phone could not keep the photo. Its storage may be full: free some space, then add it again.',
    late: (names: string) => `Sent after the photo window closed: ${names}`,
  },
  // Staff take a photo down (audit A35).
  takeDown: {
    title: 'Take a photo down',
    lead: 'For a photo that should not be kept, such as one showing a classmate’s face. It goes from every screen, share card and journal, and cannot be brought back. The student reads your reason.',
    photo: 'Photo',
    reason: 'Reason',
    reasonHint: 'At least 3 characters. The student sees it in their inbox.',
    button: 'Take it down',
    done: 'The photo was taken down, and the student told why.',
  },
  grammar: {
    check: 'Check spelling and grammar',
    size: 'Spelling and grammar are checked on this phone. The first check downloads about 8 MB; after that it works offline too.',
    none: 'No spelling or grammar suggestions.',
    list: 'Spelling and grammar suggestions',
    use: (text: string) => `Use “${text}”`,
    remove: 'Remove it',
    failed: 'The checker could not start. Try again.',
    offline: 'The checker needs one download first. Try again when you are online.',
  },
  ai: {
    improve: 'Improve my method',
    noNames:
      "Write no one's name in the method: it is sent to the AI without the names Praxis knows, but not without others.",
    title: 'A clearer version',
    lead: 'Compare the two. Your method changes only if you choose to use the new version.',
    yours: 'Yours',
    suggested: 'Suggested',
    use: 'Use the new version',
    keep: 'Keep mine',
    marked:
      'Words the suggestion changes are marked: struck out in yours, highlighted in the suggestion. Choose the version you want.',
    offline: 'AI help needs a connection. Spelling and grammar still work on this phone.',
    tooLong: (max: number) =>
      `"Improve my method" takes up to ${max.toLocaleString('en-IN')} characters. Shorten the method to use it.`,
  },
  // A sheet opened by mistake, with nothing on it, gives its place back (audit A8).
  giveBack: {
    action: 'Not cooking this? Give the place back',
    lead: 'Nothing is written on this sheet yet, so it can go and someone else can take the place.',
  },
  // Text replaced on the sheet, to read and put back (ADR-0004 rule 4, audit A22).
  revisions: {
    title: 'Earlier versions',
    lead: 'Text replaced on this sheet is kept here. Put one back and the text it replaces is kept here too.',
    reason: {
      conflict: 'Replaced when another device saved',
      returned: 'As it was when your professor sent the sheet back',
      restored: 'Replaced when you put back an earlier version',
    } as Record<string, string>,
    use: 'Put this text back',
    unsaved: 'Some changes are not saved yet. Wait until the page says Saved, then try again.',
  },
  refused: {
    title: 'Changes not applied',
    lead: 'This record was submitted before these changes reached it, so they were not saved. Copy anything you need.',
    removedLead:
      'Your professor took this sheet off before these changes reached it, so they were not saved. Copy anything you need.',
    dismiss: 'Done',
  },
  submit: {
    action: 'Submit',
    title: 'Submit this record?',
    lead: (name: string) =>
      `It is signed off as ${name}, with the date and time now. After that you cannot change it.`,
    confirm: 'Submit and sign off',
    notSaved: 'Some changes are not saved yet. Wait until the page says Saved, then submit.',
    photosWaiting:
      'Some photos have not uploaded yet. Wait until they are in, or remove the ones that cannot go, then submit.',
    done: (name: string, when: string) => `Signed off by ${name} on ${when}.`,
    late: 'Submitted after the photo window closed: your professor decides',
    queued: 'Submit waits on this phone and goes as soon as you are back online.',
    // As the server says them (J5.5): checked on the phone before a submit waits offline.
    missing: {
      method: 'Write the method before submitting.',
      procedure: 'Write the procedure you followed before submitting.',
      lines: 'Add at least one ingredient.',
      quantity: 'Give every ingredient a quantity.',
    },
  },
  start: (dish: string) => `Open ${dish}`,
  continue: (dish: string) => `Continue ${dish}`,
  view: (dish: string) => `See your ${dish}`,
  // Who cooks a dish together (Phase 21a).
  teamTitle: (dish: string) => `How are you cooking ${dish}?`,
  teamLead:
    'Students who cook a dish together are one team. Choose how you are cooking it; your professor can change it later.',
  together: (students: number) =>
    students === 1
      ? 'Together with the student already on it'
      : `Together with the ${students} students already on it`,
  joinTeam: (no: number, students: number) =>
    students === 1
      ? `With the student cooking alone (${no})`
      : `With team ${no} (${students} students)`,
  alone: 'Separately, on my own',
  // Picking dishes (Phase 15e).
  places: (taken: number, places: number) =>
    taken >= places
      ? places === 1
        ? 'Its one place is taken'
        : `All ${places} places are taken`
      : `${taken} of ${places} ${places === 1 ? 'place' : 'places'} taken`,
  pickUntil: (time: string) =>
    `Pick your dishes by ${time}. A dish takes as many students as it has places; you may cook more than one.`,
  /** A practical with activities (ADR-0028): not only dishes to cook (16f acceptance). */
  pickUntilMixed: (time: string) =>
    `Pick what you will do by ${time}. Each dish or activity takes as many students as it has places; you may take more than one.`,
  pickClosedMixed: (time: string) =>
    `Picking closed at ${time}. What you took is below; ask your professor to move you to another.`,
  pickClosed: (time: string) =>
    `Picking closed at ${time}. Your dishes are below; ask your professor to put you on another.`,
  noCourse: 'Other',
  another: 'Pick another dish',
  anotherTitle: 'Another dish from the syllabus',
  anotherLead: 'This session lets you cook a dish from the subject’s syllabus instead.',
  anotherEmpty: 'The syllabus has no other dishes.',
  requests: {
    tab: 'Requests',
    loading: 'Loading requests',
    unreachable: 'Requests could not be loaded.',
    emptyTitle: 'No requests',
    empty: 'When a student needs an ingredient the catalogue lacks, it waits here.',
    used: (n: number) => (n === 1 ? 'On 1 record' : `On ${n} records`),
    choice: 'What to do',
    more: 'More requests are waiting. They appear as you deal with these.',
    add: 'Add to the catalogue',
    merge: 'Same as an ingredient already there',
    mergeWith: 'Ingredient',
    pick: 'Choose the ingredient',
    reject: 'Turn down',
    note: 'Note for the student (optional)',
    done: 'Done.',
  },
} as const;
