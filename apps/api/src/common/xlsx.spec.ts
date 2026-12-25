import { readSheet } from 'read-excel-file/node';
import { buildXlsx, columnName } from './xlsx.js';

describe('buildXlsx', () => {
  it('round-trips Persian text, numbers and markup-looking text as plain strings', async () => {
    const buf = buildXlsx([
      ['نام', 'مبلغ', 'یادداشت'],
      ['علی <b>', 2500000, '=HYPERLINK("x")'],
      [null, 0, 'a & b\u0001'],
    ]);
    const rows = await readSheet(buf);
    expect(rows).toEqual([
      ['نام', 'مبلغ', 'یادداشت'],
      ['علی <b>', 2500000, '=HYPERLINK("x")'],
      [null, 0, 'a & b'],
    ]);
  });

  it('names columns past Z', () => {
    expect([columnName(0), columnName(25), columnName(26), columnName(701), columnName(702)]).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
  });
});
