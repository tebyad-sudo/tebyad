import { sanitizePlain } from './sanitize.js';

describe('sanitizePlain', () => {
  it('keeps comparison signs and ampersands as typed', () => {
    for (const t of ['pH < 7.35', 'سن > 65 و BP < 90', 'A & B', 'K<3.5', '2 &lt; 3 "نقل"']) {
      expect(sanitizePlain(t)).toBe(t.replace('&lt;', '<'));
    }
  });

  it('removes tags', () => {
    expect(sanitizePlain('<b>عنوان</b> <script>alert(1)</script>تست')).toBe('عنوان تست');
    expect(sanitizePlain('x < 5 <img src=x onerror=alert(1)> y')).toBe('x < 5  y');
  });
});
