import { describe, expect, it } from 'vitest';
import { splitHtmlIntoArticle } from './word-import.js';
import { flattenLists } from './word-layout.js';

const p = (s: string) => `<p>${s}</p>`;
const b = (s: string) => p(`<strong>${s}</strong>`);

describe('Word files without Heading styles', () => {
  it('labelled template: title from both names, sections in order, keywords apart, empty parts left out', () => {
    const a = splitHtmlIntoArticle(
      [p('عنوان فارسی:'), p('داروی نمونه'), p('عنوان انگلیسی'), p('Sampledrug'), p('کلمات کلیدی'), p('نمونه، سمپل، sample'), p('اشکال دارویی'), '<ul><li>قرص</li></ul>', p('هشدارها'), p('🗹'), p('نکات مهم'), p('متن نکته')].join(''),
      'sampledrug.docx',
    );
    expect(a.title).toBe('داروی نمونه (Sampledrug)');
    expect(a.sections).toEqual([
      { heading: 'اشکال دارویی', html: '<ul><li>قرص</li></ul>' },
      { heading: 'نکات مهم', html: '<p>متن نکته</p>' },
    ]);
    expect(a.keywords.slice(0, 3)).toEqual(['نمونه', 'سمپل', 'sample']);
    expect(a.summary).toBeNull();
  });

  it('bold titles after an empty line become sections; bold words in a line do not', () => {
    const a = splitHtmlIntoArticle([b('راهنمای نمونه'), p(''), b('بخش اول'), p('متن <strong>مهم</strong> یک'), p(''), b('بخش دوم'), p('متن دو')].join(''), 'x.docx');
    expect(a.title).toBe('راهنمای نمونه');
    expect(a.sections.map((s) => s.heading)).toEqual(['بخش اول', 'بخش دوم']);
    expect(a.sections[0]!.html).toBe('<p>متن <strong>مهم</strong> یک</p>');
  });

  it('no structure at all: one section and a warning, never everything in the summary', () => {
    const a = splitHtmlIntoArticle(p('یک متن ساده') + p('ادامه'), 'plain.docx');
    expect(a).toMatchObject({ title: 'plain', summary: null, sections: [{ heading: 'توضیح' }] });
    expect(a.warnings).toHaveLength(2);
  });

  it('Heading styles still win over labels', () => {
    const a = splitHtmlIntoArticle(`<h1>عنوان اصلی</h1>${p('خلاصه')}<h2>بخش</h2>${p('عنوان')}${p('نکات مهم')}`, 'x.docx');
    expect(a).toMatchObject({ title: 'عنوان اصلی', summary: 'خلاصه' });
    expect(a.sections).toHaveLength(1);
  });

  it('flattenLists removes wrappers made only by deep indents', () => {
    expect(flattenLists('<ul><li><ul><li><ul><li>x</li></ul></li></ul></li></ul>')).toBe('<ul><li>x</li></ul>');
    expect(flattenLists('<ul><li>a<ul><li>x</li></ul></li></ul>')).toBe('<ul><li>a<ul><li>x</li></ul></li></ul>');
  });
});
