// Words of the getting-started guide on the home screen (Kishan, 15 Dec 2026).
export const g = {
  hide: 'Hide this guide',
  go: 'Open',
  doneWord: '(done)',
  progress: (done: number, of: number) => `${done} of ${of} done`,
  setup: {
    title: 'Set up your college',
    lead: 'Do these in order: each step needs the ones before it. A step is ticked as soon as it is done, and this guide goes away when all are.',
    steps: [
      {
        key: 'programme',
        title: 'Add your programme',
        what: 'The degree, such as Bachelor of Hotel Management, and how many semesters it has. Academic › Add a programme.',
        to: '/academic',
      },
      {
        key: 'batch',
        title: 'Add its batches',
        what: 'The students who joined in one year, such as 2026. Students and their teachers belong to a batch.',
        to: '/academic',
      },
      {
        key: 'semester',
        title: 'Give each batch its semester dates',
        what: 'When the current semester runs for each batch. Practicals on those dates are filed under it.',
        to: '/academic',
      },
      {
        key: 'subject',
        title: 'Add the subjects',
        what: 'The practical subjects of the syllabus, each in its semester, with the dishes of its syllabus.',
        to: '/academic',
      },
      {
        key: 'teacher',
        title: 'Add your professors and give each a batch',
        what: 'Add them under People, then Academic › Add a teacher on each batch. A professor sees only the batches they teach.',
        to: '/people',
      },
      {
        key: 'lab',
        title: 'Add your labs and print their posters',
        what: 'The kitchens where practicals happen. Put each lab’s attendance poster on its wall: students scan it to be marked present.',
        to: '/academic',
      },
      {
        key: 'students',
        title: 'Add your students',
        what: 'One by one, or a whole class from a spreadsheet (People › Import and export). Only name and email are needed to start.',
        to: '/people',
      },
      {
        key: 'catalogue',
        title: 'Fill the catalogue',
        what: 'Ingredients with their rates, and dishes with their recipes, each in its course. Check the Courses tab matches the way your college serves a menu.',
        to: '/catalogue',
      },
    ],
  },
  professor: {
    title: 'How a practical runs',
    lead: 'Your part, from planning to marks. Each step opens where you do it.',
    steps: [
      {
        key: 'plan',
        title: 'Plan the practical',
        what: 'Sessions › Plan: the batch, the day and time, the lab, and the menu by course with each dish’s team size.',
        to: '/sessions',
      },
      {
        key: 'pick',
        title: 'Students pick their dishes',
        what: 'They choose from the menu on their phones. Open the practical’s live view to see who is on which dish and to place anyone left.',
        to: '/sessions',
      },
      {
        key: 'attendance',
        title: 'Attendance',
        what: 'Students scan the lab’s poster, or the code you open on the practical’s attendance page. A student with a new phone asks from it; you approve under People.',
        to: '/sessions',
      },
      {
        key: 'review',
        title: 'Review the sheets',
        what: 'Submitted sheets wait in Reviews: rate, mark, write your feedback and sign off, or return one for correction.',
        to: '/reviews',
      },
    ],
  },
} as const;
