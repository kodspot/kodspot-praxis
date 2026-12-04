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
