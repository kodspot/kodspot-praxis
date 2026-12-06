import { describe, expect, it } from 'vitest';
import { costPaise, stripPersonal } from './writing.ts';

describe('stripPersonal (ADR-0007)', () => {
  it('takes out emails and phone numbers, and keeps quantities, times and temperatures', () => {
    const text =
      'Mail asha.k@example.com or call +91 98450 12345 / 0831-2405678. Boil 500 ml for 10 min at 180 C, 2 tbsp.';
    const { text: out, restore } = stripPersonal(text);
    expect(out).not.toContain('asha.k@example.com');
    expect(out).not.toMatch(/98450|2405678/);
    expect(out).toBe(
      'Mail [[P1]] or call [[P2]] / [[P3]]. Boil 500 ml for 10 min at 180 C, 2 tbsp.',
    );
    // The answer gets the student's own text back.
    expect(restore(out)).toBe(text);
  });
});

describe('stripPersonal with the people and college the server knows', () => {
  it('takes out names, URNs and college names in any case, whole words only', () => {
    const { text, restore } = stripPersonal(
      'Asha Kulkarni (URN-0042) at KLE Belagavi: asha folds the dough; Ashaland stays.',
      ['Asha Kulkarni', 'Asha', 'Kulkarni', 'URN-0042', 'KLE Belagavi', 'KLE'],
    );
    expect(text).toBe('[[P1]] ([[P3]]) at [[P2]]: [[P4]] folds the dough; Ashaland stays.');
    // Longest first, so the full name is one placeholder. Each comes back exactly as written.
    expect(restore('[[P4]] folds the dough. [[P1]], [[P3]], [[P2]].')).toBe(
      'asha folds the dough. Asha Kulkarni, URN-0042, KLE Belagavi.',
    );
  });

  it('strips a name that is also a cooking word, and gives the word back', () => {
    const { text, restore } = stripPersonal('Tear the basil leaves. By Basil Rao.', [
      'Basil Rao',
      'Basil',
      'Rao',
    ]);
    expect(text).not.toMatch(/basil/i);
    expect(restore(text)).toBe('Tear the basil leaves. By Basil Rao.');
  });

  it('takes a name with full stops, brackets and other pattern characters as written (ASVS V1.2.9)', () => {
    const known = ['K.L.E. (Belagavi)', 'D*Souza', 'Rao+', '[Mess]'];
    const { text, restore } = stripPersonal(
      'At K.L.E. (Belagavi) with D*Souza, Rao+ and [Mess]; KXLXEX Belagavi stays.',
      known,
    );
    for (const word of known) expect(text).not.toContain(word);
    expect(text.match(/\[\[P\d\]\]/g)).toHaveLength(4);
    // A full stop is a full stop, not "any character".
    expect(text).toContain('KXLXEX Belagavi stays.');
    expect(restore(text)).toBe(
      'At K.L.E. (Belagavi) with D*Souza, Rao+ and [Mess]; KXLXEX Belagavi stays.',
    );
  });

  it('leaves a placeholder it did not make, and a word shaped like one, alone', () => {
    const { text, restore } = stripPersonal('Step [[P7]] for P12.', ['P12']);
    expect(text).toBe('Step [[P7]] for P12.');
    expect(restore(text)).toBe('Step [[P7]] for P12.');
  });
});

describe('costPaise', () => {
  it('prices Claude Haiku 5.5 tokens in paise at the budget rate', () => {
    // 700 in and 500 out: $0.00007 + $0.00025 = $0.00032, about 3 paise.
    expect(costPaise(700, 500)).toBeCloseTo(3.04, 2);
    expect(costPaise(0, 0)).toBe(0);
  });
});
