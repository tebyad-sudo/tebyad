/**
 * Persian text normalization (architecture doc, "یکسان‌سازی متن فارسی").
 *
 * Applied before storing searchable text AND before every search query, so that
 * Arabic/Persian letter variants, ZWNJ habits, diacritics and digit systems all
 * match each other. Keep this function pure and deterministic: the database
 * search columns are generated from its output, so changing it requires a
 * re-index migration.
 */

const ARABIC_TO_PERSIAN_LETTERS: Record<string, string> = {
  '\u064A': '\u06CC', // ي  -> ی
  '\u0649': '\u06CC', // ى  -> ی
  '\u0643': '\u06A9', // ك  -> ک
  '\u0629': '\u0647', // ة  -> ه
  '\u0624': '\u0648', // ؤ  -> و
  '\u0625': '\u0627', // إ  -> ا
  '\u0623': '\u0627', // أ  -> ا
  '\u0671': '\u0627', // ٱ  -> ا
};

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Arabic diacritics (harakat, tanwin, shadda, sukun, superscript alef). */
const DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = /\u0640/g;
/** ZWNJ, ZWJ, LRM/RLM, BOM, soft hyphen and other invisible format chars. */
const INVISIBLES = /[\u200C\u200D\u200E\u200F\uFEFF\u00AD]/g;
const WHITESPACE = /\s+/g;

/** Converts Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII 0-9. */
export function toEnglishDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const p = PERSIAN_DIGITS.indexOf(ch);
    if (p !== -1) {
      out += String(p);
      continue;
    }
    const a = ARABIC_DIGITS.indexOf(ch);
    out += a !== -1 ? String(a) : ch;
  }
  return out;
}

/**
 * Normalizes Persian text for indexing and matching.
 *
 * - Arabic letter variants -> Persian (ي→ی، ك→ک، ...)
 * - removes diacritics and tatweel
 * - ZWNJ (half-space) becomes a regular space, so "می‌شود", "میشود" and
 *   "می شود" all produce tokens that can be matched (trigram handles "میشود").
 * - digits -> ASCII
 * - collapses whitespace, trims, lower-cases Latin text
 */
export function normalizePersian(input: string | null | undefined): string {
  if (!input) return '';
  let s = input.normalize('NFC');
  s = s.replace(/[\u064A\u0649\u0643\u0629\u0624\u0625\u0623\u0671]/g, (c) => ARABIC_TO_PERSIAN_LETTERS[c] ?? c);
  s = s.replace(DIACRITICS, '').replace(TATWEEL, '');
  s = s.replace(INVISIBLES, ' ');
  s = toEnglishDigits(s);
  s = s.replace(WHITESPACE, ' ').trim();
  return s.toLowerCase();
}
