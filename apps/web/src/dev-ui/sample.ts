// Synthetic sample content for the design preview only. No real people.
export const DIRECTIONS = [
  {
    key: 'mise',
    name: 'Mise',
    feel: 'A calm chef’s journal. Warm paper, ink and paprika, serif headlines, photo-first cards and soft springs.',
    fonts: 'Fraunces and Instrument Sans',
    defaultMode: 'light',
  },
  {
    key: 'pass',
    name: 'Pass',
    feel: 'The kitchen pass at full service. Dark first, one electric accent, oversized type, pills and snappy motion.',
    fonts: 'Bricolage Grotesque and Instrument Sans',
    defaultMode: 'dark',
  },
  {
    key: 'glass',
    name: 'Glasshouse',
    feel: 'Depth and light. Translucent sheets over food colour — tomato, turmeric, basil — and a floating tab bar.',
    fonts: 'Manrope',
    defaultMode: 'light',
  },
] as const;

export type DirectionKey = (typeof DIRECTIONS)[number]['key'];

export const STUDENT = { name: 'Diya Kulkarni', role: 'Student · BHM Year 1' };
export const PROFESSOR = { name: 'Prof. Anand Rao', role: 'Professor · Food Production' };

export const TODAY = {
  number: '18',
  title: 'South Indian Thali',
  when: '10:00 – 13:00 · Kitchen 2',
  batch: 'BHM Year 1 · Batch B',
  dishes: ['Sambar', 'Lemon Rice', 'Cabbage Poriyal', 'Rava Kesari'],
};

export const LINES = [
  { name: 'Cooked rice', quantity: '600', unit: 'g', prep: 'Cooled, grains separate' },
  { name: 'Lemon juice', quantity: '45', unit: 'ml', prep: 'Fresh, strained' },
  { name: 'Peanuts', quantity: '40', unit: 'g', prep: 'Roasted, skins off', manual: true },
  { name: 'Mustard seeds', quantity: '5', unit: 'g' },
  { name: 'Curry leaves', quantity: '12', unit: 'nos', prep: 'Washed, patted dry' },
  { name: 'Turmeric', quantity: '2', unit: 'g' },
  { name: 'Green chilli', quantity: '2', unit: 'nos', prep: 'Slit lengthwise' },
];

export const METHOD =
  'Heat oil in a kadai and splutter the mustard seeds. Add peanuts and fry till golden, then chilli, curry leaves and turmeric. Take off the heat, fold in the rice and lemon juice, and adjust salt.';

export const ROSTER = [
  { name: 'Aarav Shetty', detail: 'URN 24HM031', status: 'present', time: '10:02' },
  { name: 'Diya Kulkarni', detail: 'URN 24HM017', status: 'present', time: '10:02' },
  {
    name: 'Ishaan Patil',
    detail: 'URN 24HM022',
    status: 'present',
    time: '10:03',
    flag: 'Location unknown',
  },
  {
    name: 'Meera Joshi',
    detail: 'URN 24HM040',
    status: 'late',
    time: '10:19',
    flag: 'Scanned late',
  },
  { name: 'Rohan Desai', detail: 'URN 24HM011', status: 'absent' },
];

export const QUEUE = [
  { name: 'Diya Kulkarni', dish: 'Lemon Rice', status: 'submitted' },
  { name: 'Aarav Shetty', dish: 'Lemon Rice', status: 'submitted' },
  { name: 'Ishaan Patil', dish: 'Sambar', status: 'submitted' },
  { name: 'Meera Joshi', dish: 'Rava Kesari', status: 'reviewed' },
  { name: 'Rohan Desai', dish: 'Cabbage Poriyal', status: 'draft' },
];

export const STATUS_LABELS: Record<string, string> = {
  present: 'Present',
  late: 'Late',
  absent: 'Absent',
  submitted: 'Submitted',
  reviewed: 'Reviewed',
  draft: 'Draft',
  open: 'Window open',
};
