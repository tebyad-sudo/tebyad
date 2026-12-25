import { describe, expect, it } from 'vitest';
import { hashedName, parseRange } from './product-files.js';

describe('parseRange', () => {
  it('no header = whole file', () => expect(parseRange(undefined, 100)).toBeNull());
  it('closed range', () => expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 }));
  it('open end', () => expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 }));
  it('suffix', () => expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 }));
  it('end past the size is clamped', () => expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 }));
  it('start past the size is unsatisfiable', () => expect(parseRange('bytes=100-', 100)).toBe('invalid'));
  it('multi-range falls back to the whole file', () => expect(parseRange('bytes=0-1,5-6', 100)).toBeNull());
});

describe('hashedName', () => {
  it('keeps an allowed extension', () => expect(hashedName('audio', 'Episode 1.MP3', 'a'.repeat(64))).toBe(`${'a'.repeat(32)}.mp3`));
  it('rejects a wrong type', () => expect(() => hashedName('book', 'x.exe', 'a'.repeat(64))).toThrow());
  it('rejects an image as a book', () => expect(() => hashedName('book', 'x.png', 'a'.repeat(64))).toThrow());
});
