import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import mammoth from 'mammoth';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { extractEquations, restoreEquations } from './omml.js';
import type { ArticleSection } from './search-text.js';
import { detectLayout } from './word-layout.js';

export interface ParsedArticle {
  title: string;
  summary: string | null;
  sections: ArticleSection[];
  /** Spelling variants for search («کلمات کلیدی»); not shown to readers. */
  keywords: string[];
  warnings: string[];
}

/** Stores one picture from the file and returns its URL, or null to drop it. */
export type ImageSaver = (bytes: Buffer, contentType: string) => Promise<string | null>;

/** Picture types browsers show. Word's EMF/WMF (old equation pictures, clip art) are not. */
const WEB_IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']); // never SVG: it can carry script
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Word -> article (DEC-026: one file = one article with standard headings; DEC-084 bulk import).
 *
 * Rules:
 * - The first "Title" or Heading 1 paragraph is the article title (falls back to the file name).
 * - Every Heading 1/2 starts a new section; its text is the section heading.
 * - Text before the first section heading becomes the summary.
 * - A file without Heading styles is read by its labels or bold titles (word-layout.ts);
 *   if it has neither, the whole text becomes one section.
 * - Tables are kept (with merged cells); equations become MathML (omml.ts);
 *   pictures go to object storage through `saveImage` (data URIs without it).
 * - Output HTML is sanitized.
 */
export async function parseWordArticle(buffer: Buffer, fileName: string, saveImage?: ImageSaver): Promise<ParsedArticle> {
  const warnings: string[] = [];
  let input = buffer;
  let maths: string[] = [];
  try {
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
  } catch {
    warnings.push('فرمول‌های فایل خوانده نشد');
  }
  let dropped = 0;
  const result = await mammoth.convertToHtml(
    { buffer: input },
    {
      // Empty paragraphs separate titles in files without Heading styles; removed below.
      ignoreEmptyParagraphs: false,
      styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h3:fresh"],
      convertImage: mammoth.images.imgElement(async (image) => {
        const type = image.contentType.toLowerCase();
        const bytes = await image.readAsBuffer();
        if (!WEB_IMAGES.has(type) || bytes.length > MAX_IMAGE_BYTES) {
          dropped++;
          return { src: '' };
        }
        if (!saveImage) return { src: `data:${type};base64,${bytes.toString('base64')}` };
        return { src: (await saveImage(bytes, type)) ?? '' };
      }),
    },
  );
  if (dropped > 0) warnings.push(`${dropped} تصویر با قالب EMF/WMF/SVG یا بزرگ‌تر از ۸ مگابایت حذف شد؛ آن را PNG/JPG کنید`);
  warnings.push(...result.messages.filter((m) => m.type === 'warning' && !/^Unrecognised (paragraph|run) style/.test(m.message)).map((m) => m.message));
  const html = restoreEquations(result.value.replace(/<img src=""[^>]*>/g, ''), maths);
  return splitHtmlIntoArticle(html, fileName, warnings);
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

  const baseName = fileName.replace(/\.docx$/i, '');
  let keywords: string[] = [];
  if (sections.length === 0 && summaryHtml) {
    const layout = detectLayout(summaryHtml);
    if (layout) {
      title ??= layout.title ? sanitizePlain(layout.title) : null;
      sections.push(...layout.sections);
      keywords = layout.keywords.map(sanitizePlain);
    } else {
      sections.push({ heading: 'توضیح', html: summaryHtml });
      warnings.push('هیچ تیتری در فایل پیدا نشد؛ همه متن در یک بخش آمد');
    }
    summaryHtml = '';
  }
  // The file name is often the English name of the topic: useful for search when it is not the title.
  if (title && /^[A-Za-z][^_]*$/.test(baseName) && !/^T(ebyad)?App/.test(baseName) && !title.includes(baseName)) keywords.push(baseName);
  if (!title) warnings.push('عنوان در فایل پیدا نشد؛ نام فایل به‌جای آن آمد');

  for (const s of sections) s.html = sanitizeRichHtml(s.html.replace(/<p>\s*<\/p>/g, ''));
  const summary = sanitizePlain(summaryHtml) || null;

  return {
    title: title ?? baseName,
    summary,
    sections: sections.filter((s) => s.html !== '' || s.heading !== ''),
    keywords: [...new Set(keywords)],
    warnings,
  };
}
