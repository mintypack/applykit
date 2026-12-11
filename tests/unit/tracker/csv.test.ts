import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from '../../../src/lib/tracker/csv';

const ROWS = [
  ['a', 'b', 'c'],
  ['x, y', 'say "hi"', ''],
  ['multi\nline', '2', '3'],
];

describe('csv', () => {
  it('parses quoting, BOM and line endings', () => {
    const text = '﻿a,b,c\r\n"x, y","say ""hi""",\r\n"multi\nline",2,3\n';
    expect(parseCsv(text)).toEqual(ROWS);
  });

  it('round trips', () => {
    expect(parseCsv(toCsv(ROWS))).toEqual(ROWS);
  });

  it('quotes only when needed', () => {
    expect(toCsv([['plain', 'a,b', 'q"']])).toBe('plain,"a,b","q"""\r\n');
  });

  it('drops blank lines', () => {
    expect(parseCsv('a,b\n\n\r\nc,d\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
});
