import { describe, expect, it } from 'vitest';
import { normalizeUrn } from './urn.ts';

describe('normalizeUrn', () => {
  it('takes case, spaces and pasted look-alikes as one URN', () => {
    expect(normalizeUrn(' kle21 bhm001 ')).toBe('KLE21BHM001');
    expect(normalizeUrn('KLE\u200b21BHM001')).toBe('KLE21BHM001');
    expect(normalizeUrn('ＫＬＥ21BHM001')).toBe('KLE21BHM001');
    expect(normalizeUrn('2CE\t19-04')).toBe('2CE19-04');
  });
});
