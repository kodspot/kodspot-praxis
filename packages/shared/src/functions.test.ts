import { describe, expect, it } from 'vitest';
import { changedTerms, functionNumber, type PermittedTerms } from './functions.ts';

const permitted: PermittedTerms = {
  heldOn: '2026-05-23',
  startTime: '12:30',
  endTime: '14:00',
  labId: null,
  venue: 'Basic Training Restaurant',
  pricePaise: 35000,
  nature: 'Meeting',
  paxMax: 20,
};

describe('changedTerms', () => {
  it('finds nothing when the terms are as permitted, whatever their case or spaces', () => {
    expect(
      changedTerms(permitted, {
        ...permitted,
        venue: ' basic training restaurant',
        nature: 'meeting ',
      }),
    ).toEqual([]);
  });
  it('names each term that needs the principal again', () => {
    expect(
      changedTerms(permitted, {
        ...permitted,
        heldOn: '2026-05-24',
        endTime: '15:00',
        labId: 'lab',
        venue: null,
        pricePaise: 40000,
        nature: 'Lunch',
        paxMax: 21,
      }),
    ).toEqual(['date', 'time', 'venue', 'price', 'kind of function', 'guests']);
  });
  it('lets the guests go down, never up, without the principal', () => {
    expect(changedTerms(permitted, { ...permitted, paxMax: 15 })).toEqual([]);
    expect(changedTerms(permitted, { ...permitted, paxMax: 40 })).toEqual(['guests']);
  });
});

describe('functionNumber', () => {
  it('writes the college prefix, the year and a padded number', () => {
    expect(functionNumber('KLEGSHMCT/', 2026, 7)).toBe('KLEGSHMCT/2026/007');
    expect(functionNumber('', 2026, 123)).toBe('2026/123');
    expect(functionNumber('  ', 2027, 1000)).toBe('2027/1000');
  });
});
