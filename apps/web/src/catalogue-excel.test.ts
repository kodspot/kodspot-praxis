import { describe, expect, it } from 'vitest';
import { catalogueFiles, EXAMPLE, workbook } from './catalogue-excel.ts';
import { sheetToCsv } from './excel.ts';

describe('reading a filled workbook', () => {
  it('turns each row into one CSV line, quoting what needs it and keeping row numbers', () => {
    expect(
      sheetToCsv([
        ['Name', 'Aliases', 'Unit', 'Category'],
        ['Chilli, green', 'hari "mirch"', 'g', null],
        ['Ghee', 'two\nlines', 'g', 2.5],
        [null, null, null, null],
        [new Date('2026-12-09T00:00:00Z'), true, 'pc', ''],
      ]),
    ).toBe(
      [
        'Name,Aliases,Unit,Category',
        '"Chilli, green","hari ""mirch""",g,',
        'Ghee,two lines,g,2.5',
        ',,,',
        '2026-12-09,true,pc,',
      ].join('\n'),
    );
  });

  it('finds the Ingredients and Dishes sheets in any case, and ignores the rest', () => {
    const files = catalogueFiles([
      { sheet: 'How to fill', data: [['ignored']] },
      { sheet: ' dishes ', data: [['Dish code'], ['IND-01']] },
    ]);
    expect(files).toEqual({ dishes: 'Dish code\nIND-01' });
  });
});

describe('the workbook it writes', () => {
  it('puts the template’s example only on the How to fill sheet', () => {
    const [ingredients, dishes, howTo] = workbook({ ingredients: [], dishes: [] }, []);
    expect(ingredients?.data).toHaveLength(1);
    expect(dishes?.data).toHaveLength(1);
    expect(JSON.stringify(howTo?.data)).toContain('Jeera rice');
  });

  it('writes a dish as one row per line, its own details on the first row only', () => {
    const [, dishes] = workbook(EXAMPLE, []);
    const rows = dishes?.data.slice(1) ?? [];
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual([
      'IND-01',
      'Jeera rice',
      4,
      25,
      '',
      150,
      'g',
      'Basmati rice',
      300,
      'g',
      'washed, soaked',
      // Its kind (ADR-0028), on the first row only.
      'dish',
    ]);
    expect(rows[1]).toEqual(['IND-01', '', '', '', '', '', '', 'Ghee', 20, 'g', '', '']);
  });
});
