import { describe, expect, it } from 'vitest';
import { firstThatFit, MAX_PHOTOS, MAX_RECORDS } from './journal-choice.ts';

const records = (photos: number[]) => photos.map((n, i) => ({ id: `r${i}`, photos: n }));

describe('firstThatFit (audit A33)', () => {
  it('chooses every record when all fit', () => {
    expect([...firstThatFit(records([3, 6, 0]))]).toEqual(['r0', 'r1', 'r2']);
  });

  it('stops before the record that would pass the photo limit', () => {
    const chosen = firstThatFit(records(Array.from({ length: 60 }, () => 6)));
    expect(chosen.size).toBe(MAX_PHOTOS / 6);
  });

  it('stops at the record limit', () => {
    expect(firstThatFit(records(Array.from({ length: 120 }, () => 0))).size).toBe(MAX_RECORDS);
  });
});
