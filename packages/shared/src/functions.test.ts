import { describe, expect, it } from 'vitest';
import { changedTerms, functionNumber, prospectusStamp, type PermittedTerms } from './functions.ts';

const permitted: PermittedTerms = {
  heldOn: '2026-05-23',
  startTime: '12:30',
  endTime: '14:00',
  labId: null,
  venue: 'Basic Training Restaurant',
  pricePaise: 35000,
  nature: 'Meeting',
  paxMax: 20,
  partyName: 'Synthetic Traders',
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
        partyName: 'Other Synthetic Party',
      }),
    ).toEqual(['date', 'time', 'venue', 'price', 'kind of function', 'guests', 'booking party']);
  });
  it('lets the guests go down, never up, without the principal', () => {
    expect(changedTerms(permitted, { ...permitted, paxMax: 15 })).toEqual([]);
    expect(changedTerms(permitted, { ...permitted, paxMax: 40 })).toEqual(['guests']);
    // No limit at all is more guests than were permitted (audit A42).
    expect(changedTerms(permitted, { ...permitted, paxMax: null })).toEqual(['guests']);
  });
  it('sends a new booking party back, but not one given before the party was kept (audit A42)', () => {
    expect(changedTerms(permitted, { ...permitted, partyName: ' synthetic traders' })).toEqual([]);
    expect(changedTerms(permitted, { ...permitted, partyName: null })).toEqual(['booking party']);
    const { partyName: _, ...older } = permitted;
    expect(changedTerms(older, { ...permitted, partyName: 'Anyone' })).toEqual([]);
  });
});

describe('functionNumber', () => {
  it('writes the college prefix, the year and a padded number', () => {
    expect(functionNumber('KLEGSHMCT/', 2026, 7)).toBe('KLEGSHMCT/2026/007');
    expect(functionNumber('', 2026, 123)).toBe('2026/123');
    expect(functionNumber('  ', 2027, 1000)).toBe('2027/1000');
  });
});

describe('prospectusStamp', () => {
  const latest = { version: 2, latest: 2, samePermission: true };
  it('leaves only the latest version of a standing permission unmarked', () => {
    expect(prospectusStamp('permitted', true, latest)).toBeNull();
    expect(prospectusStamp('completed', true, latest)).toBeNull();
    // A change waits for the principal: the earlier permission, and its paper, still stand.
    expect(prospectusStamp('awaiting', true, latest)).toBeNull();
  });
  it('marks an older version, the working plan and a draft', () => {
    expect(prospectusStamp('permitted', true, { ...latest, version: 1, latest: 3 })).toBe(
      'REPLACED BY VERSION 3',
    );
    expect(prospectusStamp('permitted', true, null)).toBe('NOT ISSUED');
    expect(prospectusStamp('draft', false, null)).toBe('DRAFT');
    expect(prospectusStamp('awaiting', false, null)).toBe('DRAFT');
  });
  it('marks a version issued under a permission that is no longer the one in force (review)', () => {
    // Withdrawn and permitted again, or permitted again for changed terms.
    expect(prospectusStamp('permitted', true, { ...latest, samePermission: false })).toBe(
      'ISSUED UNDER AN EARLIER PERMISSION',
    );
  });
  it('never lets a paper of a banquet order that is not permitted look as if it were', () => {
    for (const printing of [null, latest]) {
      expect(prospectusStamp('withdrawn', false, printing)).toBe('PERMISSION WITHDRAWN');
      expect(prospectusStamp('refused', false, printing)).toBe('NOT PERMITTED');
      expect(prospectusStamp('cancelled', false, printing)).toBe('CANCELLED');
    }
  });
});
