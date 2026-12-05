import { describe, expect, it } from 'vitest';
import { costPaise, stripPersonal } from './writing.ts';

describe('stripPersonal (ADR-0007)', () => {
  it('takes out emails and phone numbers, and keeps quantities, times and temperatures', () => {
    const text =
      'Mail asha.k@example.com or call +91 98450 12345 / 0831-2405678. Boil 500 ml for 10 min at 180 C, 2 tbsp.';
    const out = stripPersonal(text);
    expect(out).not.toContain('asha.k@example.com');
    expect(out).not.toMatch(/98450|2405678/);
    expect(out).toContain('[email]');
    expect(out).toContain('[phone]');
    expect(out).toContain('500 ml for 10 min at 180 C, 2 tbsp');
  });
});

describe('stripPersonal with the people and college the server knows', () => {
  it('takes out names, URNs and college names in any case, whole words only', () => {
    const out = stripPersonal(
      'Asha Kulkarni (URN-0042) at KLE Belagavi: asha folds the dough; Ashaland stays.',
      ['Asha Kulkarni', 'Asha', 'Kulkarni', 'URN-0042', 'KLE Belagavi', 'KLE'],
    );
    expect(out).toBe('[name] ([name]) at [name]: [name] folds the dough; Ashaland stays.');
  });
});

describe('costPaise', () => {
  it('prices Claude Haiku 5.5 tokens in paise at the budget rate', () => {
    // 700 in and 500 out: $0.00007 + $0.00025 = $0.00032, about 3 paise.
    expect(costPaise(700, 500)).toBeCloseTo(3.04, 2);
    expect(costPaise(0, 0)).toBe(0);
  });
});
