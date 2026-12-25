import { toEnglishDigits } from '@tebyad/shared';

/**
 * Removes personal data from a question before it is sent to the external LLM
 * (DEC-025 risk note). Conservative: false positives only cost a little context.
 *
 * - Iranian mobile and landline numbers, national IDs, card/file numbers (any run of 8+ digits)
 * - e-mail addresses
 * - one or two words after an honorific (آقای/خانم/دکتر/…) and the asking user's own names
 */
// Only honorifics that are reliably followed by a name. Words like «بیمار» are not here:
// «بیمار با تب» would lose clinical context.
const TITLES = ['آقای', 'اقای', 'خانم', 'دکتر', 'جناب', 'سرکار'];

export function redactPersonalData(input: string, knownNames: (string | null | undefined)[] = []): string {
  let s = toEnglishDigits(input);
  s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[ایمیل]');
  s = s.replace(/(?:\+98|0098|0)?9\d{2}[\s-]?\d{3}[\s-]?\d{4}/g, '[شماره]');
  s = s.replace(/\d[\d\s-]{6,}\d/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[عدد]' : m));
  const titles = TITLES.join('|');
  // Up to two words after a title are treated as a name (we cannot tell a surname from a clinical word).
  s = s.replace(new RegExp(`(^|[\\s،,(])(${titles})\\s+[\\p{L}\\u200c]+(?:\\s+[\\p{L}\\u200c]+)?`, 'gu'), (_m, pre: string, title: string) => `${pre}${title} [نام]`);
  for (const name of knownNames) {
    const n = name?.trim();
    if (n && n.length >= 2) s = s.split(n).join('[نام]');
  }
  return s.replace(/\s{2,}/g, ' ').trim();
}
