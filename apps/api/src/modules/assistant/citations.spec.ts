import { describe, expect, it } from 'vitest';
import { extractCitations } from './assistant.service.js';

describe('extractCitations', () => {
  it('keeps in-range citations in first-seen order, Persian or Latin digits', () => {
    expect(extractCitations('الف [۲] ب [1] ج [2] د [7]', 3)).toEqual([2, 1]);
    expect(extractCitations('بدون ارجاع', 3)).toEqual([]);
    expect(extractCitations('[0] [4]', 3)).toEqual([]);
  });
});
