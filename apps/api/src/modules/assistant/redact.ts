import { normalizePersian, toEnglishDigits } from '@tebyad/shared';

/**
 * Removes personal data from a question before it is sent to the external LLM
 * (DEC-025 risk note). Conservative: false positives only cost a little context.
 *
 * - Iranian mobile and landline numbers, national IDs, card/file numbers (any run of 8+ digits)
 * - e-mail addresses
 * - one or two words after an honorific (آقای/خانم/دکتر/…), unless they are clinical or
 *   ordinary words, and the asking user's own names
 */
// Only honorifics that are reliably followed by a name. Words like «بیمار» are not here:
// «بیمار با تب» would lose clinical context.
const TITLES = ['آقای', 'اقای', 'خانم', 'دکتر', 'جناب', 'سرکار'];

/** Words that follow «خانم»/«آقای»/«دکتر» without being a name. Not listed = treated as a name, so words that are also surnames (جوان، سالم) stay out. */
const NOT_A_NAME = new Set(
  [
    'باردار', 'حامله', 'شیرده', 'یائسه', 'نولی‌پار', 'مولتی‌پار', 'زائو', 'میانسال', 'میان‌سال', 'مسن', 'سالمند', 'بالغ', 'نوجوان',
    'مجرد', 'متاهل', 'چاق', 'لاغر', 'سیگاری', 'معتاد', 'مبتلا', 'مشکوک', 'بیمار', 'دیابتی', 'هایپرتنسیو', 'هیپرتانسیو', 'آسمی', 'صرعی',
    'بستری', 'ساله', 'سال', 'ماهه', 'هفته', 'مراجعه', 'مراجعه‌کننده', 'دچار', 'دارای', 'تحت', 'بدون', 'فاقد', 'کاندید',
    'با', 'به', 'از', 'در', 'که', 'و', 'یا', 'را', 'برای', 'بعد', 'پس', 'قبل', 'هم', 'چه', 'چیست', 'چند', 'است', 'دارد', 'داشته', 'داروساز', 'متخصص', 'عمومی',
  ].map((w) => normalizePersian(w)),
);

export function redactPersonalData(input: string, knownNames: (string | null | undefined)[] = []): string {
  let s = toEnglishDigits(input);
  s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[ایمیل]');
  s = s.replace(/(?:\+98|0098|0)?9\d{2}[\s-]?\d{3}[\s-]?\d{4}/g, '[شماره]');
  s = s.replace(/\d[\d\s-]{6,}\d/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[عدد]' : m));
  // After a title: up to two words are a name, but a clinical or ordinary word ends it, so
  // «خانم باردار مبتلا به دیابت» keeps its meaning.
  const titles = TITLES.join('|');
  s = s.replace(new RegExp(`(^|[\\s،,(])(${titles})((?:\\s+(?!(?:${titles})\\s)[\\p{L}\\u200c]+){1,2})`, 'gu'), (all, pre: string, title: string, rest: string) => {
    const words = rest.trim().split(/\s+/);
    const stop = words.findIndex((w) => NOT_A_NAME.has(normalizePersian(w)));
    if (stop === 0) return all;
    const kept = stop === -1 ? [] : words.slice(stop);
    return [`${pre}${title} [نام]`, ...kept].join(' ');
  });
  for (const name of knownNames) {
    const n = name?.trim();
    if (n && n.length >= 2) s = s.split(n).join('[نام]');
  }
  return s.replace(/\s{2,}/g, ' ').trim();
}
