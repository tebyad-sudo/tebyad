import { expect, it } from 'vitest';
import { readExcelRows } from './excel-rows.js';
import { buildXlsx } from './xlsx.js';

const COLUMNS = { front: ['رو'], back: ['پشت'] };

it('uses the given column order only when the first row is not a header', async () => {
  const bare = buildXlsx([['a', 'b'], ['c', 'd']]);
  expect(await readExcelRows(bare, COLUMNS, ['front', 'back'])).toEqual([{ __row: 1, front: 'a', back: 'b' }, { __row: 2, front: 'c', back: 'd' }]);
  expect(await readExcelRows(bare, COLUMNS)).toEqual([]);
  expect(await readExcelRows(buildXlsx([['پشت', 'رو'], ['b', 'a']]), COLUMNS, ['front', 'back'])).toEqual([{ __row: 2, front: 'a', back: 'b' }]);
});
