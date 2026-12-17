import mammoth from 'mammoth';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import type { ArticleSection } from './search-text.js';

export interface ParsedArticle {
  title: string;
  summary: string | null;
  sections: ArticleSection[];
  warnings: string[];
}

/**
 * Word -> article (DEC-026: one file = one article with standard headings).
 *
 * Rules:
 * - The first "Title" or Heading 1 paragraph is the article title (falls back to the file name).
 * - Every Heading 1/2 starts a new section; its text is the section heading.
 * - Text before the first section heading becomes the summary.
 * - Output HTML is sanitized. Images are kept inline (data URIs) for now;
 *   moving them to object storage is a follow-up (see docs/tasks).
 */
export async function parseWordArticle(buffer: Buffer, fileName: string): Promise<ParsedArticle> {
  const result = await mammoth.convertToHtml(
    { buffer },
    {
      styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h3:fresh"],
    },
  );
  const warnings = result.messages.filter((m) => m.type === 'warning').map((m) => m.message);
  return splitHtmlIntoArticle(result.value, fileName, warnings);
}

/** Exported for unit tests: splits mammoth HTML on h1/h2 boundaries. */
export function splitHtmlIntoArticle(html: string, fileName: string, warnings: string[] = []): ParsedArticle {
  const parts = html.split(/(<h[12][^>]*>[\s\S]*?<\/h[12]>)/i).filter((p) => p.trim() !== '');
  let title: string | null = null;
  let summaryHtml = '';
  const sections: ArticleSection[] = [];
  let current: ArticleSection | null = null;

  for (const part of parts) {
    const heading = /^<h([12])[^>]*>([\s\S]*?)<\/h\1>$/i.exec(part.trim());
    if (heading) {
      const text = sanitizePlain(heading[2] ?? '');
      if (!text) continue;
      if (title === null && heading[1] === '1') {
        title = text;
        continue;
      }
      current = { heading: text, html: '' };
      sections.push(current);
    } else if (current) {
      current.html += part;
    } else {
      summaryHtml += part;
    }
  }

  for (const s of sections) s.html = sanitizeRichHtml(s.html);
  const summary = sanitizePlain(summaryHtml) || null;
  if (sections.length === 0) warnings.push('هیچ تیتر استانداردی (Heading 1/2) در فایل پیدا نشد');

  return {
    title: title ?? fileName.replace(/\.docx$/i, ''),
    summary,
    sections: sections.filter((s) => s.html !== '' || s.heading !== ''),
    warnings,
  };
}
