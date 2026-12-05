import { describe, expect, it } from 'vitest';
import { wordDiff } from './word-diff.ts';

describe('wordDiff', () => {
  it('marks the words one version dropped and the other added', () => {
    const { before, after } = wordDiff('wash rice and recieve it', 'Wash the rice and receive it');
    expect(before).toEqual([
      { text: 'wash ', changed: true },
      { text: 'rice and ', changed: false },
      { text: 'recieve ', changed: true },
      { text: 'it', changed: false },
    ]);
    expect(after).toEqual([
      { text: 'Wash the ', changed: true },
      { text: 'rice and ', changed: false },
      { text: 'receive ', changed: true },
      { text: 'it', changed: false },
    ]);
  });

  it('joins back into the exact texts', () => {
    const before = 'Roast semolina.\n\nAdd  water, stir.';
    const after = '1. Roast the semolina.\n2. Add water and stir.';
    const diff = wordDiff(before, after);
    expect(diff.before.map((p) => p.text).join('')).toBe(before);
    expect(diff.after.map((p) => p.text).join('')).toBe(after);
  });

  it('marks nothing when the texts match, and everything against an empty text', () => {
    expect(wordDiff('same words', 'same words').after).toEqual([
      { text: 'same words', changed: false },
    ]);
    expect(wordDiff('', 'new text').after).toEqual([{ text: 'new text', changed: true }]);
  });
});
