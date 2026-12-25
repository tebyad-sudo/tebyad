import { normalizePersian } from '@tebyad/shared';
import type { ArticleSection } from './search-text.js';

/**
 * Structure of Word files that do not use Heading styles (the content team's real
 * files). Two layouts are recognised:
 *
 * 1. Labelled templates (drugs, orders and prescriptions): a line that is exactly one of
 *    LABELS starts a part: «عنوان», «اورد/ نسخه», «نکات مهم», «کلمات کلیدی» …
 * 2. Free text with bold titles (ECG guide, differential diagnosis): a short bold line
 *    after an empty line starts a section.
 *
 * «کلمات کلیدی» holds spelling variants for search; it is returned apart from the text.
 */
export interface LayoutResult {
  title: string | null;
  sections: ArticleSection[];
  keywords: string[];
}

interface Block {
  html: string;
  text: string;
  isParagraph: boolean;
  bold: boolean;
  empty: boolean;
}

type Role = 'title' | 'titleFa' | 'titleEn' | 'keywords' | 'section';
const key = (s: string) => normalizePersian(s).replace(/\s*\/\s*/g, '/').replace(/[\s:：]+$/u, '').replace(/^\s+/, '');
const LABELS = new Map<string, { role: Role; heading: string }>(
  (
    [
      ['عنوان', 'title'],
      ['عنوان فارسی', 'titleFa'],
      ['عنوان انگلیسی', 'titleEn'],
      ['کلمات کلیدی', 'keywords'],
      ['کلید واژه ها', 'keywords'],
      ['دسته بندی', 'section'],
      ['اشکال دارویی', 'section'],
      ['اندیکاسیون ها و دوز دارو', 'section'],
      ['عوارض دارویی شایع', 'section', 'عوارض دارویی شایع'],
      ['عوارض دارویی', 'section'],
      ['کلاس دارو در بارداری', 'section', 'بارداری و شیردهی'],
      ['بارداری و شیردهی', 'section'],
      ['کنتراندیکاسیون ها', 'section'],
      ['کنتراندیکاسیون', 'section', 'کنتراندیکاسیون ها'],
      ['کنتراندیکاسیون های مطلق', 'section', 'کنتراندیکاسیون ها'],
      ['تداخلات دارویی', 'section'],
      ['هشدارها', 'section'],
      ['اورد/ نسخه', 'section', 'اوردر / نسخه'],
      ['اوردر/ نسخه', 'section', 'اوردر / نسخه'],
      ['اوردر', 'section'],
      ['نسخه', 'section'],
      ['نکات مهم', 'section'],
      ['نکات بیشتر', 'section'],
    ] as [string, Role, string?][]
  ).map(([label, role, heading]) => [key(label), { role, heading: heading ?? label }]),
);

const textOf = (html: string) => html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const hasMedia = (html: string) => /<(img|math|table)\b/i.test(html);

/** Top-level elements of mammoth output (nested lists and tables stay whole). */
function blocks(html: string): Block[] {
  const out: Block[] = [];
  let depth = 0;
  let from = 0;
  for (const m of html.matchAll(/<(\/?)([a-z0-9]+)(?:\s[^>]*?)?(\/?)>/gi)) {
    if (m[3] || /^(img|br|hr)$/i.test(m[2]!)) continue;
    if (!m[1]) {
      if (depth === 0) from = m.index;
      depth++;
    } else if (--depth === 0) out.push(block(html.slice(from, m.index + m[0].length)));
  }
  return out;
}

function block(html: string): Block {
  const text = textOf(html).trim();
  const notBold = textOf(html.replace(/<strong>[\s\S]*?<\/strong>/gi, '')).trim();
  // Bullets the template leaves empty («🗹», «☸») are not content.
  const empty = !/[\p{L}\p{N}]/u.test(text) && !hasMedia(html);
  return { html, text, isParagraph: /^<p[\s>]/i.test(html), bold: !empty && notBold === '', empty };
}

const splitKeywords = (list: Block[]) =>
  list
    .flatMap((b) => textOf(b.html.replace(/<\/(li|p)>/gi, '\n')).split(/[\n،,؛;]+/))
    .map((w) => w.replace(/^[\s\-•*]+|\s+$/g, ''))
    // Longer or colon-ended lines are sentences around the list, not keywords.
    .filter((w) => /[\p{L}\p{N}]/u.test(w) && w.length <= 80 && !/[:：]$/.test(w));

const cleanHeading = (s: string) => s.replace(/\s+/g, ' ').replace(/[\s:：]+$/u, '').trim();
const join = (list: Block[]) => list.filter((b) => !b.empty).map((b) => b.html).join('');

/** Word's deep indents arrive as lists inside otherwise empty list items; keep the inner list only. */
export function flattenLists(html: string): string {
  const wrapper = /<(ul|ol)><li>(<(ul|ol)>(?:(?!<\/?(?:ul|ol)>)[\s\S])*<\/\3>)<\/li><\/\1>/g;
  let out = html;
  for (let i = 0; i < 9 && wrapper.test(out); i++) out = out.replace(wrapper, '$2');
  return out;
}

export function detectLayout(input: string): LayoutResult | null {
  const all = blocks(flattenLists(input));
  const labels = all.map((b) => (b.isParagraph && b.text.length <= 40 ? LABELS.get(key(b.text)) : undefined));
  if (labels.filter(Boolean).length >= 2) return labelled(all, labels);
  return boldTitles(all);
}

function labelled(all: Block[], labels: ({ role: Role; heading: string } | undefined)[]): LayoutResult {
  const parts: { role: Role; heading: string; body: Block[] }[] = [];
  const before: Block[] = [];
  all.forEach((b, i) => {
    const l = labels[i];
    if (l) parts.push({ ...l, body: [] });
    else (parts.at(-1)?.body ?? before).push(b);
  });
  const value = (role: Role) => {
    const p = parts.find((x) => x.role === role);
    return p ? cleanHeading(p.body.filter((b) => !b.empty).map((b) => b.text).join(' ')) : '';
  };
  const fa = value('titleFa');
  const en = value('titleEn');
  const title = value('title') || (fa && en ? `${fa} (${en})` : fa || en) || null;
  const sections = parts.filter((p) => p.role === 'section').map((p) => ({ heading: p.heading, html: join(p.body) })).filter((s) => s.html !== '');
  const intro = join(before);
  if (intro) sections.unshift({ heading: 'توضیح', html: intro });
  return { title, sections, keywords: [...new Set(parts.filter((p) => p.role === 'keywords').flatMap((p) => splitKeywords(p.body)))] };
}

/** «Short, bold, on its own»: not a sentence, a caption in brackets or a lead-in ending with a colon. */
const titleLike = (b: Block) => b.isParagraph && b.bold && !hasMedia(b.html) && b.text.length <= 110 && !/[.؛:：]$/u.test(b.text) && !/^[("«[]/.test(b.text) && !/^[A-Za-z ]+:\S/.test(b.text);

function boldTitles(all: Block[]): LayoutResult | null {
  const list = [...all];
  while (list[0]?.empty) list.shift();
  // A bold first line that stands apart from the text (an empty line follows before any list) is the title.
  let title: string | null = null;
  if (list[0] && titleLike(list[0])) {
    const next = list[1];
    if (next?.empty || (next && titleLike(next) && list[2]?.empty)) title = cleanHeading(list.shift()!.text);
  }
  const heads = list.map((b, i) => titleLike(b) && (i === 0 || list[i - 1]!.empty));
  if (heads.filter(Boolean).length < 2) return null;
  // When everything is bold, bold says nothing: show the text in normal weight.
  if (list.every((b) => b.empty || b.bold)) for (const b of list) b.html = b.html.replace(/<\/?strong>/g, '');
  const sections: ArticleSection[] = [];
  const keywords: string[] = [];
  let current: { heading: string; body: Block[] } = { heading: 'توضیح', body: [] };
  const flush = () => {
    if (normalizePersian(current.heading).startsWith('کلمات کلیدی')) keywords.push(...splitKeywords(current.body));
    else {
      const body = join(current.body);
      if (body) sections.push({ heading: current.heading, html: body });
    }
  };
  list.forEach((b, i) => {
    // «کلمات کلیدی …:» ends with a colon but is still a title.
    if (heads[i] || (b.isParagraph && b.bold && b.text.length <= 110 && normalizePersian(b.text).startsWith('کلمات کلیدی'))) {
      flush();
      current = { heading: cleanHeading(b.text), body: [] };
    } else current.body.push(b);
  });
  flush();
  return sections.length > 0 ? { title, sections, keywords: [...new Set(keywords)] } : null;
}
