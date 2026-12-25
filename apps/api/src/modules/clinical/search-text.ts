import { normalizePersian } from '@tebyad/shared';

export interface ArticleSection {
  heading: string;
  html: string;
}

/** Strips tags so section HTML can be indexed as plain text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&[a-z]+;/gi, ' ');
}

/** Builds the normalized search columns for an article (title + summary + every section + hidden keywords). */
export function buildSearchColumns(title: string, summary: string | null, sections: ArticleSection[], keywords: string[] = []) {
  return {
    searchTitle: normalizePersian(title),
    searchBody: normalizePersian([summary ?? '', ...sections.map((s) => `${s.heading} ${htmlToText(s.html)}`), ...keywords].join(' ')),
  };
}
