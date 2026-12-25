import sanitizeHtml from 'sanitize-html';

/**
 * Every piece of admin-provided HTML (articles from Word, question stems,
 * explanations, flashcards from Anki) is sanitized on the SERVER before it is
 * stored, because the web app renders it with dangerouslySetInnerHTML.
 * Scripts, event handlers, iframes, styles and javascript: URLs are removed.
 */
const MATHML_TAGS = [
  'math', 'mrow', 'mi', 'mn', 'mo', 'mtext', 'mspace', 'mfrac', 'msqrt', 'mroot', 'msup', 'msub', 'msubsup',
  'munder', 'mover', 'munderover', 'mmultiscripts', 'mprescripts', 'mtable', 'mtr', 'mtd',
];

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'br', 'hr', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'mark',
    'ul', 'ol', 'li', 'blockquote', 'code', 'pre', 'span', 'div',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
    'a', 'img', 'figure', 'figcaption', 'audio',
    // MathML Core, for equations from Word (DEC-084). No href/style attributes are allowed on it.
    ...MATHML_TAGS,
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height'],
    audio: ['src', 'controls'],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
    '*': ['dir'],
    math: ['display', 'alttext'],
    mo: ['fence', 'separator', 'largeop', 'stretchy'],
    mi: ['mathvariant'],
    mfrac: ['linethickness'],
    mover: ['accent'],
  },
  allowedSchemes: ['https', 'http', 'mailto'],
  allowedSchemesByTag: { img: ['https', 'data'], audio: ['https'] },
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer nofollow', target: '_blank' }),
    h1: 'h2',
  },
};

export function sanitizeRichHtml(html: string): string {
  return sanitizeHtml(html, OPTIONS).trim();
}

/**
 * Plain text only (titles, option labels, ticket messages): tags are removed, and `<`, `>`
 * and `&` stay as typed («pH < 7.35»). The result is TEXT, so the web app must render it as
 * text; anything shown with dangerouslySetInnerHTML goes through sanitizeRichHtml instead.
 */
export function sanitizePlain(text: string): string {
  // A `<` that no `>` closes is a "less than" sign, not a tag; keep the parser from eating what follows.
  const input = text.replace(/<(?![^<]*>)/g, '&lt;');
  return sanitizeHtml(input, { allowedTags: [], allowedAttributes: {} })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .trim();
}
