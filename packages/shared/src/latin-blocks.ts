/** Paragraph-level elements that hold text only, not other paragraphs or lists. */
const LEAF = /<(p|li|td|th|h[1-6])(\s[^>]*)?>((?:(?!<\/?(?:p|li|ul|ol|table|tr|td|th|h[1-6]|div)\b)[\s\S])+)<\/\1>/gi;
const PERSIAN = /[\u0600-\u06EF\u06FA-\u06FF\uFB50-\uFEFC]/;

/**
 * A purely Latin line inside right-to-left text is reordered by the browser: the order
 * «2 Large IV Line» is shown as «Large IV Line 2», which changes a medical order. Such
 * lines are isolated as left-to-right. A Persian line that merely starts with a Latin
 * word stays right-to-left (that is why `dir="auto"` is not used). For display only.
 */
export function isolateLatinLines(html: string): string {
  return html.replace(LEAF, (whole, tag: string, attrs: string | undefined, body: string) => {
    const text = body.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
    if (!/[A-Za-z]/.test(text) || PERSIAN.test(text) || /<bdi\b/i.test(body)) return whole;
    return `<${tag}${attrs ?? ''}><bdi dir="ltr">${body}</bdi></${tag}>`;
  });
}

/** Undoes isolateLatinLines before an edited text is saved. */
export const removeIsolation = (html: string): string => html.replace(/<\/?bdi\b[^>]*>/gi, '');
