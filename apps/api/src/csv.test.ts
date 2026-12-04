import { expect, it } from 'vitest';
import { parseCsv } from './csv.ts';

it('reads quoted fields, doubled quotes, both line ends, and a byte-order mark', () => {
  const text = '﻿name,email\r\n"Rao, Asha",asha@example.com\n"He said ""hi""",x@example.com\n\n';
  expect(parseCsv(text)).toEqual([
    ['name', 'email'],
    ['Rao, Asha', 'asha@example.com'],
    ['He said "hi"', 'x@example.com'],
  ]);
});

it('keeps empty fields and a last line without a line end', () => {
  expect(parseCsv('a,,c\nd,e,')).toEqual([
    ['a', '', 'c'],
    ['d', 'e', ''],
  ]);
});
