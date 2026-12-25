import { buildXlsx } from '../src/common/xlsx.js';

/** Test spreadsheets come from the app's own writer (src/common/xlsx.ts). */
export const makeXlsx = (rows: (string | number | null)[][]): Buffer => buildXlsx(rows);
