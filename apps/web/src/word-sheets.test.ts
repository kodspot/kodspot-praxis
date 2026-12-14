import { describe, expect, it } from 'vitest';
import { sheetBlocks, type WordSheet } from './word-sheets.ts';

const base: Omit<WordSheet, 'kind' | 'dishName'> = {
  sheetNo: 1,
  recordOn: '2026-12-14',
  pax: 4,
  cookingTimeMin: 30,
  temperatureC: 180,
  status: 'submitted',
  method: 'The steps.',
  notes: 'Something seen.',
  review: null,
  signoffName: null,
  submittedAt: null,
  lines: [
    {
      ingredientName: 'Dinner plate',
      quantity: 4,
      unitId: 'pc',
      miseEnPlace: null,
      amountPaise: null,
    },
  ],
};
const sheet = (more: Pick<WordSheet, 'kind' | 'dishName'>): WordSheet => ({ ...base, ...more });
const text = (blocks: ReturnType<typeof sheetBlocks>) => JSON.stringify(blocks);

describe('a sheet in the Word file (J4.14, ADR-0028)', () => {
  it('prints an activity with its covers, materials, procedure and observations, never costed', () => {
    const out = text(
      sheetBlocks(sheet({ kind: 'activity', dishName: 'Table setup' }), new Map([['pc', 'pc']])),
    );
    for (const expected of [
      '4 covers',
      'Material',
      'Dinner plate',
      'Procedure followed',
      'Observations',
    ])
      expect(out).toContain(expected);
    for (const absent of ['Total', 'Cooking time', '°C', 'Ingredient', 'Mise en place', 'Amount'])
      expect(out).not.toContain(absent);
  });

  it('prints a dish as before: ingredients, the cost and the method', () => {
    const out = text(sheetBlocks(sheet({ kind: 'food_production', dishName: 'Pulao' }), new Map()));
    for (const expected of [
      '4 pax',
      'Cooking time 30 min',
      'Ingredient',
      'Amount',
      'Total',
      'Method',
      'Notes',
    ])
      expect(out).toContain(expected);
  });
});
