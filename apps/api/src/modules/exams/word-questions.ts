import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import mammoth from 'mammoth';
import { normalizePersian } from '@tebyad/shared';
import { extractEquations, restoreEquations } from '../clinical/omml.js';

/**
 * Exam questions from a Word file as the content team writes them (Q-021 sample):
 *
 *   سؤال ۱            or   ۷۲- stem on the same line   or   ❓ سؤال ۳۵
 *   موضوع: …               (optional; also «متن سؤال:», «شرح حال:», «گزینه‌ها:»)
 *   الف) … ب) … ج) … د) …  (✅ on the right one, or)
 *   پاسخ صحیح: ب) …        (before or after the explanation; or «گزینه (ب) صحیح است» in it)
 *   پاسخ تشریحی: …
 *
 * The parser never guesses the right answer: a question without a clear, agreeing
 * answer is returned with `errors` and is not imported. An answer that is only named
 * inside the explanation is accepted with a warning, so the editor checks it.
 */
export interface WordQuestion {
  /** Number written in the file; null when the header is missing. */
  number: number | null;
  topic: string | null;
  /** Safe-to-sanitize HTML lines. */
  stem: string[];
  options: string[];
  /** 0-based. */
  correct: number | null;
  explanation: string[];
  errors: string[];
  warnings: string[];
}

export type QuestionImageSaver = (bytes: Buffer, contentType: string) => Promise<string | null>;

const LETTERS = ['الف', 'ب', 'ج', 'د', 'ه', 'و'];
const LETTER = '(الف|ب|ج|د|ه|و)';
const HEADER = /^[^\p{L}\p{N}]*(?:سوال|پرسش)\s*(?:شماره\s*)?(\d{1,4})\s*[:.)\-–]?\s*$/u;
const NUMBERED = /^[^\p{L}\p{N}]*(\d{1,4})\s*[-–.)]\s*(?=\D)\S/u;
const OPTION = new RegExp(`^[^\\p{L}\\p{N}]*${LETTER}\\s*[).\\-–:]\\s*`, 'u');
const ANSWER = new RegExp(`^[^\\p{L}\\p{N}]*(?:پاسخ|جواب|گزینه)(?:\\s*(?:صحیح|درست))?\\s*[:：]?\\s*(?:گزینه\\s*)?[«"(]?\\s*${LETTER}(?![\\p{L}\\p{N}])\\s*[»")]?\\s*(?:(?:صحیح|درست)\\s*است)?[).\\-–:]?\\s*(.*)$`, 'u');
const EXPLANATION = /^[^\p{L}\p{N}]*(?:(?:پاسخ|توضیح|جواب)\s*تشریحی|تشریح|توضیحات?|پاسخ)\s*[:：]\s*/u;
const TOPIC = /^موضوع\s*[:：]\s*(.+)$/u;
const LABEL = /^[^\p{L}\p{N}]*(?:متن سوال|سوال|شرح حال|گزینه ?ها)\s*[:：]\s*/u;
/** «گزینه (ب) …», «پس پاسخ صحیح (ب) است»; a bare letter needs a verdict right after it. */
const NAMED = new RegExp(
  `(?:گزینه|پاسخ|جواب)\\s*(?:ی\\s*)?(?:(?:صحیح|درست)\\s*)?[:：]?\\s*(?:[«"(]\\s*${LETTER}\\s*[»")]|${LETTER}\\s*\\)?(?=\\s*(?:صحیح|درست|نادرست|غلط|اشتباه|بهترین|است)))\\s*((?:[^\\s.،؛]+\\s*){0,4})`,
  'gu',
);
/** «پاسخ صحیح: ب) …» written after the explanation. */
const LATE_ANSWER = /^[^\p{L}\p{N}]*(?:پاسخ|جواب|گزینه)\s*(?:صحیح|درست)\s*[:：]/u;
const NEGATIVE_VERDICT = /نادرست|غلط|اشتباه|غیر/u;
const NEGATIVE_STEM = /نادرست|غلط|اشتباه|نیست|نمی|بجز|به جز|غیر|کمتر|منع|ممنوع/u;
/** Left over from copying out of a chat tool. */
const JUNK = /^ask chatgpt$/u;
const TICK = /[✅✔☑]\uFE0F?/gu;
/** A case stem: "آقای ۴۰ ساله…"; used only to find a question whose header is missing. */
const CASE_START = /^(?:آقا|اقا|خانم|مرد|زن|کودک|نوزاد|شیرخوار|دختر|پسر|بیمار)\S*\s(?:.{0,40}?)\d+\s*(?:ساله|ماهه|روزه|هفته)/u;

const strip = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
/** Text used for matching only; `html` is what gets stored. */
const plain = (html: string) => normalizePersian(strip(html));

interface Line {
  html: string;
  text: string;
}

/**
 * Removes the part of an HTML line that `re` matched in its normalized text. The
 * prefix is found by growing the raw text until its normalized form covers the match.
 */
function dropPrefix(line: Line, matched: string): string {
  const raw = strip(line.html);
  const want = matched.trim();
  let n = 0;
  while (n < raw.length && normalizePersian(raw.slice(0, n)).length < want.length) n++;
  while (n < raw.length && /[\s\u200c\u200e\u200f]/.test(raw[n]!)) n++;
  // Inline markup (sub, sup, images) is kept when the prefix is plain text; otherwise fall back to text.
  let seen = 0;
  let i = 0;
  const open: string[] = [];
  while (i < line.html.length && seen < n) {
    if (line.html[i] === '<') {
      const end = line.html.indexOf('>', i);
      const tag = line.html.slice(i, end + 1);
      if (tag.startsWith('</')) open.pop();
      else if (!tag.endsWith('/>') && !/^<img/i.test(tag)) open.push(tag);
      i = end + 1;
    } else {
      const ent = /^&[a-z]+;/i.exec(line.html.slice(i, i + 8));
      i += ent ? ent[0].length : 1;
      seen++;
    }
  }
  return (open.join('') + line.html.slice(i)).trim();
}

/** Block HTML from mammoth → one entry per visual line. */
export function htmlLines(html: string): Line[] {
  return html
    .replace(/<table[\s\S]*?<\/table>/gi, (t) => `\n${t.replace(/\n/g, ' ')}\n`)
    .split('\n')
    .flatMap((chunk) => (/^<table/i.test(chunk) ? [chunk] : splitBlocks(chunk)))
    .map((h) => ({ html: h.trim(), text: plain(h) }))
    .filter((l) => l.text !== '' || /<(img|math|table)/i.test(l.html));
}

/** Splits on paragraph ends and <br>, closing and reopening inline tags cut by a <br>. */
function splitBlocks(html: string): string[] {
  return html.split(/<\/?(?:p|li|ul|ol|h[1-6]|div)(?:\s[^>]*)?>/i).flatMap((block) => {
    const out: string[] = [];
    let open: string[] = [];
    for (const piece of block.split(/<br\s*\/?>/i)) {
      const start = open.join('');
      const stack = [...open];
      for (const m of piece.matchAll(/<(\/?)([a-z0-9]+)(?:\s[^>]*?)?(\/?)>/gi)) {
        if (m[1]) stack.pop();
        else if (!m[3] && m[2]!.toLowerCase() !== 'img') stack.push(m[0]);
      }
      const close = [...stack].reverse().map((t) => `</${/^<([a-z0-9]+)/i.exec(t)![1]}>`).join('');
      out.push(start + piece + close);
      open = stack;
    }
    return out;
  });
}

type Draft = WordQuestion & { state: 'stem' | 'options' | 'after' | 'explanation'; answers: Set<number>; tail: Line[] };
const draft = (number: number | null): Draft => ({ number, topic: null, stem: [], options: [], correct: null, explanation: [], errors: [], warnings: [], state: 'stem', answers: new Set(), tail: [] });

export function parseQuestionLines(lines: Line[]): WordQuestion[] {
  const out: Draft[] = [];
  let q: Draft | null = null;
  const start = (n: number | null) => {
    q = draft(n);
    out.push(q);
    return q;
  };
  /** Is this "12- …" line a question? Yes when options follow before any other question starts. */
  const leadsToOptions = (from: number, n: number) => {
    for (let i = from + 1; i < lines.length; i++) {
      const t = lines[i]!.text;
      if (HEADER.test(t) || ANSWER.test(t) || EXPLANATION.test(t)) return false;
      const m = OPTION.exec(t);
      if (m) return m[1] === LETTERS[0];
      const num = NUMBERED.exec(t);
      if (num && Number(num[1]) === n + 1) return false;
    }
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (JUNK.test(line.text)) continue;
    const cur = q as Draft | null;
    const header = HEADER.exec(line.text);
    if (header) {
      start(Number(header[1]));
      continue;
    }
    const numbered = NUMBERED.exec(line.text);
    const prev = cur?.number ?? 0;
    if (numbered && (!cur || (cur.options.length >= 2 && Number(numbered[1]) >= prev)) && leadsToOptions(i, Number(numbered[1]))) {
      const next = start(Number(numbered[1]));
      next.stem.push(dropPrefix(line, line.text.slice(0, numbered[0].length - 1)));
      continue;
    }
    if (!cur) continue; // title page, instructions

    const option = OPTION.exec(line.text);
    const index = option ? LETTERS.indexOf(option[1]!) : -1;
    if (option && index === 0 && cur.options.length >= 2) {
      // A second «الف)» without a new header: the header of this question is missing.
      const at = cur.tail.findLastIndex((l) => CASE_START.test(l.text));
      const next = draft(cur.number === null ? null : cur.number + 1);
      if (at >= 0) {
        next.stem = cur.tail.slice(at).map((l) => l.html);
        cur.explanation.splice(cur.explanation.length - (cur.tail.length - at));
        next.warnings.push('شماره سؤال در فایل نیست؛ شروع آن از روی متن پیدا شد، صورت سؤال را بررسی کنید');
      } else {
        cur.errors.push('سؤال بعد از این، تیتر «سؤال …» ندارد و مرز دو سؤال معلوم نیست');
        next.errors.push('تیتر «سؤال …» پیش از صورت سؤال نیست');
      }
      q = next;
      out.push(next);
    }
    const target = q as unknown as Draft;
    if (option && index === target.options.length && (target.state === 'stem' || target.state === 'options')) {
      if (TICK.test(line.html)) target.answers.add(index);
      TICK.lastIndex = 0;
      target.options.push(dropPrefix(line, option[0]).replace(TICK, '').trim());
      target.state = 'options';
      continue;
    }
    if (target.state !== 'stem') {
      const answer = target.state !== 'explanation' || LATE_ANSWER.test(line.text) ? ANSWER.exec(line.text) : null;
      if (answer) {
        const a = LETTERS.indexOf(answer[1]!);
        target.answers.add(a);
        const said = answer[2]!.trim();
        const same = target.options.findIndex((o) => plain(o) === said);
        if (said && same >= 0 && same !== a) target.answers.add(same);
        if (target.state !== 'explanation') target.state = 'after';
        continue;
      }
      const label = EXPLANATION.exec(line.text);
      if (label && target.state !== 'explanation') {
        const rest = dropPrefix(line, label[0]);
        target.state = 'explanation';
        if (strip(rest).trim()) target.explanation.push(rest);
        continue;
      }
      if (target.state === 'options') {
        // A wrapped option line, or an explanation without its label.
        if (target.options.length >= 4) target.state = 'explanation';
        else {
          target.options[target.options.length - 1] += `<br>${line.html}`;
          continue;
        }
      }
      target.explanation.push(line.html);
      target.tail.push(line);
      continue;
    }
    const topic = TOPIC.exec(line.text);
    if (topic && target.stem.length === 0) {
      target.topic = strip(dropPrefix(line, line.text.slice(0, line.text.length - topic[1]!.length))).trim();
      continue;
    }
    const label = LABEL.exec(line.text);
    const body = label ? dropPrefix(line, label[0]) : line.html;
    if (strip(body).trim() || /<(img|math|table)/i.test(body)) target.stem.push(body);
  }
  return out.map(finish);
}

function finish({ state: _s, tail: _t, answers, ...q }: Draft): WordQuestion {
  const stemText = plain(q.stem.join(' '));
  const named = [...plain(q.explanation.join(' ')).matchAll(NAMED)].map((m) => ({ i: LETTERS.indexOf((m[1] ?? m[2])!), negative: NEGATIVE_VERDICT.test(m[3] ?? '') }));
  // «گزینه (الف) نادرست است» names the answer only when the question asks for the wrong one.
  const verdicts = new Set(named.filter((n) => !n.negative || NEGATIVE_STEM.test(stemText)).map((n) => n.i));
  let all = answers;
  if (answers.size === 0) {
    all = verdicts;
    if (verdicts.size === 1) q.warnings.push('پاسخ صحیح از متن پاسخ تشریحی برداشت شد؛ بررسی کنید');
  } else if (verdicts.size === 1 && !verdicts.has([...answers][0]!)) {
    q.warnings.push('پاسخ اعلام‌شده با متن پاسخ تشریحی فرق دارد؛ بررسی کنید');
  }
  if (q.stem.length === 0) q.errors.push('صورت سؤال پیدا نشد');
  if (q.options.length < 2) q.errors.push('گزینه‌ها پیدا نشد (باید با «الف)»، «ب)» … شروع شوند)');
  else if (q.options.some((o) => !strip(o).trim() && !/<(img|math)/i.test(o))) q.errors.push('یک گزینه خالی است');
  else if (q.options.length < 4) q.warnings.push(`فقط ${q.options.length} گزینه دارد`);
  if (all.size === 0) q.errors.push('پاسخ صحیح مشخص نیست');
  else if (all.size > 1) q.errors.push(`پاسخ صحیح در فایل یکدست نیست (${[...all].sort((a, b) => a - b).map((i) => LETTERS[i]).join(' و ')})`);
  else {
    const [i] = all;
    if (i! < q.options.length) q.correct = i!;
    else q.errors.push('پاسخ صحیح به گزینه‌ای اشاره دارد که در فایل نیست');
  }
  if (q.explanation.length === 0) q.warnings.push('پاسخ تشریحی ندارد');
  return q;
}

/** Problems between questions: numbers that repeat or jump. */
export function numberingNotes(questions: WordQuestion[]): string[] {
  const notes: string[] = [];
  const fa = (n: number) => n.toLocaleString('fa-IR', { useGrouping: false });
  const seen = new Set<number>();
  let prev: number | null = null;
  for (const { number: n } of questions) {
    if (n === null) continue;
    if (seen.has(n)) notes.push(`شماره ${fa(n)} تکراری است`);
    else if (prev !== null && n > prev + 1) notes.push(n === prev + 2 ? `شماره ${fa(prev + 1)} در فایل نیست` : `شماره‌های ${fa(prev + 1)} تا ${fa(n - 1)} در فایل نیست`);
    seen.add(n);
    prev = n;
  }
  return notes;
}

export async function parseWordQuestions(buffer: Buffer, saveImage: QuestionImageSaver): Promise<{ questions: WordQuestion[]; notes: string[] }> {
  const notes: string[] = [];
  let input = buffer;
  let maths: string[] = [];
  const files = unzipSync(new Uint8Array(buffer));
  const doc = files['word/document.xml'];
  if (doc) {
    const extracted = extractEquations(strFromU8(doc));
    if (extracted.maths.length > 0) {
      maths = extracted.maths;
      files['word/document.xml'] = strToU8(extracted.xml);
      input = Buffer.from(zipSync(files));
    }
  }
  let dropped = 0;
  const result = await mammoth.convertToHtml(
    { buffer: input },
    {
      // Bold covers whole questions in these files; it carries no meaning.
      styleMap: ['b => '],
      convertImage: mammoth.images.imgElement(async (image) => {
        const src = await saveImage(await image.readAsBuffer(), image.contentType.toLowerCase());
        if (!src) dropped++;
        return { src: src ?? '' };
      }),
    },
  );
  if (dropped > 0) notes.push(`${dropped} تصویر با قالب پشتیبانی‌نشده حذف شد؛ آن را PNG/JPG کنید`);
  const questions = parseQuestionLines(htmlLines(restoreEquations(result.value.replace(/<img src=""[^>]*>/g, ''), maths)));
  return { questions, notes: [...notes, ...numberingNotes(questions)] };
}
