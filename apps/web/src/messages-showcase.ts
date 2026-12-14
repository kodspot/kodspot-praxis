// Strings of the showcase (J11). DESIGN_SYSTEM.md section 10.
export const sc = {
  card: {
    title: 'Showcase',
    lead: 'Show this to later batches while they do it: its photos and a caption, nothing else of the record.',
    notReviewed: 'Only reviewed records can go in the showcase.',
    // Neutral: a record may be a dish or an activity (16f).
    count: (count: number, max: number) => `${count} of ${max} from this batch`,
    caption: 'Caption (optional)',
    captionHint:
      'Shown under the photos. Do not name the student here: their name is added only if they agreed to it.',
    add: 'Add to showcase',
    save: 'Save caption',
    remove: 'Remove from showcase',
    added: 'In the showcase.',
    removed: 'Removed from the showcase.',
    full: 'This batch’s showcase for it is full: remove one first.',
    loading: 'Loading the showcase',
    unreachable: 'The showcase could not be loaded.',
  },
  strip: {
    title: 'From earlier batches',
    lead: 'The best of this dish, chosen by your professors.',
    by: (name: string) => `by ${name}`,
    from: (batch: string) => batch,
    photo: (n: number) => `Showcased dish, photo ${n}`,
  },
  settings: {
    title: 'Showcase',
    loading: 'Loading the showcase setting',
    unreachable: 'The showcase setting could not be loaded.',
    picksPerDish: 'Records of one dish a batch may show',
    hint: 'A lower number takes nothing out of the showcase: it stops new picks.',
  },
} as const;
