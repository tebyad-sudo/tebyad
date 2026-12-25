import { sanitizeRichHtml } from '../../common/sanitize.js';
import { extractEquations, ommlText, ommlToMathml, restoreEquations } from './omml.js';
import { parseWordArticle } from './word-import.js';
import { image, makeDocx, p, table } from '../../../test/docx-fixture.js';

const r = (t: string) => `<m:r><m:t>${t}</m:t></m:r>`;
const FRACTION = `<m:oMath><m:f><m:num>${r('a+1')}</m:num><m:den><m:sSup><m:e>${r('x')}</m:e><m:sup>${r('2')}</m:sup></m:sSup></m:den></m:f></m:oMath>`;

describe('Word equations (OMML → MathML)', () => {
  it('converts fractions, scripts and runs into tokens', () => {
    expect(ommlToMathml(FRACTION)).toBe(
      '<math dir="ltr" alttext="a+1 x 2"><mrow><mfrac><mrow><mi>a</mi><mo>+</mo><mn>1</mn></mrow><mrow><msup><mrow><mi>x</mi></mrow><mrow><mn>2</mn></mrow></msup></mrow></mfrac></mrow></math>',
    );
  });

  it('handles radicals, delimiters, n-ary sums, functions and matrices', () => {
    const sqrt = ommlToMathml(`<m:oMath><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${r('b')}</m:e></m:rad></m:oMath>`);
    expect(sqrt).toContain('<msqrt><mrow><mi>b</mi></mrow></msqrt>');
    const cube = ommlToMathml(`<m:oMath><m:rad><m:deg>${r('3')}</m:deg><m:e>${r('8')}</m:e></m:rad></m:oMath>`);
    expect(cube).toContain('<mroot><mrow><mn>8</mn></mrow><mrow><mn>3</mn></mrow></mroot>');
    const abs = ommlToMathml(`<m:oMath><m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e>${r('Na')}</m:e></m:d></m:oMath>`);
    expect(abs).toContain('<mo fence="true">[</mo><mrow><mi>Na</mi></mrow><mo fence="true">]</mo>');
    const sum = ommlToMathml(`<m:oMathPara><m:oMath><m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/></m:naryPr><m:sub>${r('i=1')}</m:sub><m:sup>${r('n')}</m:sup><m:e>${r('i')}</m:e></m:nary></m:oMath></m:oMathPara>`);
    expect(sum.startsWith('<math display="block"')).toBe(true);
    expect(sum).toContain('<munderover><mo largeop="true">∑</mo>');
    const fn = ommlToMathml(`<m:oMath><m:func><m:fName><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>log</m:t></m:r></m:fName><m:e>${r('x')}</m:e></m:func></m:oMath>`);
    expect(fn).toContain('<mi>log</mi></mrow><mo>&#x2061;</mo>');
    const matrix = ommlToMathml(`<m:oMath><m:m><m:mr><m:e>${r('1')}</m:e><m:e>${r('0')}</m:e></m:mr><m:mr><m:e>${r('0')}</m:e><m:e>${r('1')}</m:e></m:mr></m:m></m:oMath>`);
    expect(matrix).toContain('<mtable><mtr><mtd>');
  });

  it('escapes text and keeps unknown elements’ content', () => {
    const x = ommlToMathml(`<m:oMath><m:weird>${r('a&lt;b')}</m:weird></m:oMath>`);
    expect(x).toContain('<mi>a</mi><mo>&lt;</mo><mi>b</mi>');
    expect(ommlText(FRACTION)).toBe('a+1 x 2');
  });

  it('swaps equations for placeholders and back, display before inline', () => {
    const doc = `<w:p>${FRACTION}</w:p><w:p><m:oMathPara>${FRACTION}</m:oMathPara></w:p>`;
    const { xml, maths } = extractEquations(doc);
    expect(maths).toHaveLength(2);
    expect(xml).not.toContain('m:oMath');
    expect(restoreEquations('<p>\u27E6MATH0\u27E7 و \u27E6MATH1\u27E7</p>', maths)).toContain('<math display="block"');
  });

  it('MathML survives the sanitizer; dangerous attributes do not', () => {
    const html = sanitizeRichHtml(`<p>${ommlToMathml(FRACTION)}</p><math href="javascript:alert(1)" onclick="x"><mi style="color:red">y</mi></math>`);
    expect(html).toContain('<mfrac>');
    expect(html).not.toContain('href');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('style');
  });
});

describe('Word article import (images, tables, equations)', () => {
  const docx = makeDocx(
    p('فشار خون بالا', 'Title') +
      p('خلاصه مطلب') +
      p('تعریف', 'Heading1') +
      `<w:p><w:r><w:t xml:space="preserve">فرمول: </w:t></w:r>${FRACTION}</w:p>` +
      table([['دارو', 'دوز'], ['آملودیپین', '5mg']]) +
      image(),
  );

  it('keeps the table and the equation, and stores pictures through the saver', async () => {
    const saved: string[] = [];
    const a = await parseWordArticle(docx, 'x.docx', async (bytes, type) => {
      saved.push(type);
      return `/api/media/clinical-inline/${bytes.length}.png`;
    });
    expect(a.title).toBe('فشار خون بالا');
    expect(a.summary).toBe('خلاصه مطلب');
    expect(a.sections).toHaveLength(1);
    const html = a.sections[0]!.html;
    expect(html).toContain('<table>');
    expect(html).toContain('<td><p>آملودیپین</p></td>');
    expect(html).toContain('<mfrac>');
    expect(html).toContain('src="/api/media/clinical-inline/');
    expect(saved).toEqual(['image/png']);
  });

  it('without a saver pictures stay inline', async () => {
    const a = await parseWordArticle(docx, 'x.docx');
    expect(a.sections[0]!.html).toContain('src="data:image/png;base64,');
  });
});
