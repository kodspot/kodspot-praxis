// The principal's setup guide (Kishan, 15 Dec 2026): each step ticked from what the college has.
import { describe, expect, it } from 'vitest';
import { setupSteps } from './screens/guide.tsx';

const batch = (over: object = {}) => ({
  id: 'b',
  name: '2026',
  startYear: 2026,
  courseEndsOn: '2030-05-31',
  students: 0,
  faculty: [],
  terms: [],
  ...over,
});

describe('setupSteps', () => {
  it('starts a new college at the programme, with nothing ticked', () => {
    const steps = setupSteps({ academic: { programmes: [] }, students: 0, labs: 0, dishes: 0 });
    expect(steps?.map((x) => x.done)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(steps?.[0]?.title).toBe('Add your programme');
  });

  it('ticks each step once its item exists, and leaves out what could not be read', () => {
    const academic = {
      programmes: [
        {
          id: 'p',
          name: 'BHM',
          code: 'BHM',
          durationSemesters: 8,
          batches: [batch()],
          subjects: [],
        },
      ],
    };
    const steps = setupSteps({ academic, students: undefined, labs: 1, dishes: 0 });
    expect(Object.fromEntries((steps ?? []).map((x) => [x.key, x.done]))).toEqual({
      programme: true,
      batch: true,
      semester: false,
      subject: false,
      teacher: false,
      lab: true,
      students: undefined,
      catalogue: false,
    });
  });

  it('goes away once everything is done', () => {
    const academic = {
      programmes: [
        {
          id: 'p',
          name: 'BHM',
          code: 'BHM',
          durationSemesters: 8,
          batches: [
            batch({
              faculty: [{ userId: 'u', name: 'Teacher' }],
              terms: [{ id: 't', semesterNo: 1, startsOn: '2026-06-01', endsOn: '2026-11-30' }],
            }),
          ],
          subjects: [{ id: 's', code: 'FP1', name: 'Food Production', semesterNo: 1 }],
        },
      ],
    };
    expect(setupSteps({ academic, students: 3, labs: 1, dishes: 5 })).toBeNull();
  });
});
