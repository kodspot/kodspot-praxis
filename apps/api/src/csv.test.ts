import { expect, it } from 'vitest';
import { parseCsv } from './csv.ts';

it('reads quoted fields, doubled quotes, both line ends, and a byte-order mark', () => {
  const text = '﻿name,email\r\n"Rao, Asha",asha@example.com\n"He said ""hi""",x@example.com\n\n';
  expect(parseCsv(text).map((r) => r.cells)).toEqual([
    ['name', 'email'],
    ['Rao, Asha', 'asha@example.com'],
    ['He said "hi"', 'x@example.com'],
  ]);
});

it('keeps empty fields and a last line without a line end', () => {
  expect(parseCsv('a,,c\nd,e,').map((r) => r.cells)).toEqual([
    ['a', '', 'c'],
    ['d', 'e', ''],
  ]);
});

it('names the row each record starts on, after blank rows and line breaks inside quotes', () => {
  const text = 'name,note\n\nAsha,"two\nlines"\nRavi,one';
  expect(parseCsv(text).map((r) => [r.line, r.cells[0]])).toEqual([
    [1, 'name'],
    [3, 'Asha'],
    [5, 'Ravi'],
  ]);
});

it('refuses a cell whose quote never closes, naming the row it starts on (audit A97)', () => {
  const text = 'name,email\nAsha,asha@example.com\n"Ravi,ravi@example.com\nSita,sita@example.com';
  expect(() => parseCsv(text)).toThrow(/^Row 3: /);
  // Answered as a refusal of the file, not a failure of the server.
  expect(() => parseCsv(text)).toThrow(expect.objectContaining({ statusCode: 400 }));
});

it('refuses a quoted cell that runs over more than ten rows: two stray quotes swallow those between', () => {
  const people = Array.from({ length: 12 }, (_, i) => `Person ${i},p${i}@example.com`);
  const text = ['name,email', `"${people.join('\n')}",x`, 'Last,last@example.com'].join('\n');
  expect(() => parseCsv(text)).toThrow(/^Row 2: /);
});
