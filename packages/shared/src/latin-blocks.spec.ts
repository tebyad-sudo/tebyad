import { expect, it } from 'vitest';
import { isolateLatinLines, removeIsolation } from './latin-blocks.js';

it('isolates only lines without Persian text, in paragraphs, list items and cells', () => {
  const html = '<ol><li>2 Large IV Line</li><li>MRI ممکن است</li><li>Main<ul><li><strong>Tab. X</strong> 50mg</li></ul></li></ol><p>۱۲</p><td dir="x">5 &amp; mg</td>';
  const out = isolateLatinLines(html);
  expect(out).toBe('<ol><li><bdi dir="ltr">2 Large IV Line</bdi></li><li>MRI ممکن است</li><li>Main<ul><li><bdi dir="ltr"><strong>Tab. X</strong> 50mg</bdi></li></ul></li></ol><p>۱۲</p><td dir="x"><bdi dir="ltr">5 &amp; mg</bdi></td>');
  expect(isolateLatinLines(out)).toBe(out);
  expect(removeIsolation(out)).toBe(html);
});
