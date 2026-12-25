import { describe, expect, it } from 'vitest';
import { htmlLines, numberingNotes, parseQuestionLines } from './word-questions.js';

/** Synthetic questions in the shapes the content team's files use. */
const parse = (...lines: string[]) => parseQuestionLines(htmlLines(lines.map((l) => `<p>${l}</p>`).join('')));
const OPTIONS = ['الف) یک', 'ب) دو', 'ج) سه', 'د) چهار'];

describe('parseQuestionLines', () => {
  it('reads header, topic, options, stated answer and explanation', () => {
    const [q, ...rest] = parse('راهنمای فایل', 'سؤال ۱', 'موضوع: نمونه', 'متن سؤال: صورت <sub>۲</sub> فرضی؟', ...OPTIONS, 'پاسخ صحیح: ب) دو', 'پاسخ تشریحی: چون دو.', 'خط دوم');
    expect(rest).toEqual([]);
    expect(q).toMatchObject({ number: 1, topic: 'نمونه', stem: ['صورت <sub>۲</sub> فرضی؟'], options: ['یک', 'دو', 'سه', 'چهار'], correct: 1, explanation: ['چون دو.', 'خط دوم'], errors: [], warnings: [] });
  });

  it('reads the stem on the number line, a tick on the option and an answer after the explanation', () => {
    const [a, b] = parse('۷- صورت اول؟', 'الف) یک', 'ب) دو', 'ج) سه ✅', 'د) چهار', 'توضیحات: متن', '۸- صورت دوم؟', ...OPTIONS, 'پاسخ تشریحی: متن', 'پاسخ صحیح: د) چهار');
    expect(a).toMatchObject({ number: 7, stem: ['صورت اول؟'], correct: 2, errors: [] });
    expect(a!.options[2]).toBe('سه');
    expect(b).toMatchObject({ number: 8, correct: 3, errors: [] });
  });

  it('takes an answer named only in the explanation, with a warning', () => {
    const [q] = parse('سؤال ۲', 'صورت؟', ...OPTIONS, 'پاسخ تشریحی: گزینه (الف) نادرست است. بنابراین گزینه (ج) صحیح است.');
    expect(q).toMatchObject({ correct: 2, errors: [] });
    expect(q!.warnings.join()).toContain('پاسخ تشریحی');
  });

  it('never guesses: no answer, or two different answers, is an error', () => {
    const [none, two] = parse('سؤال ۳', 'صورت؟', ...OPTIONS, 'پاسخ تشریحی: بدون نام بردن.', 'سؤال ۴', 'صورت؟', 'الف) یک ✅', ...OPTIONS.slice(1), 'پاسخ صحیح: ب) دو');
    expect(none!.correct).toBeNull();
    expect(none!.errors).toHaveLength(1);
    expect(two!.correct).toBeNull();
    expect(two!.errors).toHaveLength(1);
  });

  it('a numbered line inside an explanation does not start a question', () => {
    const qs = parse('سؤال ۵', 'صورت؟', ...OPTIONS, 'پاسخ صحیح: الف) یک', 'پاسخ تشریحی: دلیل‌ها', '۱- دلیل اول', '۲- دلیل دوم', 'سؤال ۶', 'صورت؟', ...OPTIONS, 'پاسخ صحیح: ب) دو');
    expect(qs.map((q) => [q.number, q.correct])).toEqual([[5, 0], [6, 1]]);
    expect(qs[0]!.explanation).toEqual(['دلیل‌ها', '۱- دلیل اول', '۲- دلیل دوم']);
  });
});

it('numberingNotes reports missing and repeated numbers', () => {
  const qs = parse(...[1, 2, 4, 4].flatMap((n) => [`سؤال ${n}`, 'صورت؟', ...OPTIONS]));
  expect(numberingNotes(qs)).toEqual(['شماره ۳ در فایل نیست', 'شماره ۴ تکراری است']);
});
