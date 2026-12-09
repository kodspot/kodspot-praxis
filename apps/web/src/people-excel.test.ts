import { describe, expect, it } from 'vitest';
import { peopleCsv, peopleWorkbook } from './people-excel.ts';

describe('people in Excel', () => {
  it('reads the People sheet, or a workbook’s only sheet, and nothing else', () => {
    const people = {
      sheet: 'people',
      data: [
        ['Name', 'Email'],
        ['Asha Example', 'a@example.com'],
      ],
    };
    const guide = { sheet: 'How to fill', data: [['ignored']] };
    expect(peopleCsv([guide, people])).toBe('Name,Email\nAsha Example,a@example.com');
    expect(peopleCsv([{ ...people, sheet: 'Sheet1' }])).toBe(
      'Name,Email\nAsha Example,a@example.com',
    );
    expect(peopleCsv([guide, { ...people, sheet: 'Sheet1' }])).toBeUndefined();
  });

  it('exports everyone in the import columns with the date of birth left empty', () => {
    const [sheet, guide] = peopleWorkbook(
      [
        {
          name: 'Asha Example',
          email: 'a@example.com',
          urn: 'URN-1',
          programme: 'BHM',
          batch: '2026 A',
          role: 'student',
          status: 'active',
        },
      ],
      [{ name: 'Bachelor of Hotel Management', code: 'BHM', batches: [{ name: '2026 A' }] }],
    );
    expect(sheet?.data[1]).toEqual([
      'Asha Example',
      'a@example.com',
      'URN-1',
      '',
      'BHM',
      '2026 A',
      'student',
      'active',
    ]);
    expect(JSON.stringify(guide?.data)).toContain('Bachelor of Hotel Management: 2026 A');
  });

  it('keeps the made-up example off the People sheet of the template', () => {
    const [sheet] = peopleWorkbook([], []);
    expect(sheet?.data).toHaveLength(1);
  });
});
