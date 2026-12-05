import { describe, expect, it } from 'vitest';
import { peopleShown, SHOWN_MAX } from './people-list.ts';

const person = (i: number) => ({
  name: `Synthetic ${String(i).padStart(4, '0')}`,
  email: `p${i}@example.com`,
  urn: i % 2 ? `URN-${i}` : null,
});

describe('peopleShown', () => {
  const everyone = Array.from({ length: 3000 }, (_, i) => person(i));

  it('draws at most SHOWN_MAX rows and counts every match, so the screen can say so', () => {
    const shown = peopleShown(everyone, '');
    expect(shown.rows).toHaveLength(SHOWN_MAX);
    expect(shown.matched).toBe(3000);
  });

  it('searches everyone, not only the rows drawn', () => {
    const shown = peopleShown(everyone, '  SYNTHETIC 2999 ');
    expect(shown.rows.map((p) => p.name)).toEqual(['Synthetic 2999']);
    expect(shown.matched).toBe(1);
    expect(peopleShown(everyone, 'urn-2999').rows).toHaveLength(1);
    expect(peopleShown(everyone, 'p2999@').rows).toHaveLength(1);
  });
});
