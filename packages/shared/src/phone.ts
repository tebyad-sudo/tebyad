import { toEnglishDigits } from './persian.js';

/**
 * Iranian mobile numbers are the account identity (DEC-010: login is mobile + OTP only)
 * and the key for matching legacy users (DEC-060). Every number is stored in one
 * canonical form: `09XXXXXXXXX` (11 ASCII digits).
 */
const CANONICAL = /^09\d{9}$/;

/**
 * Returns the canonical `09XXXXXXXXX` form, or `null` if the input is not an
 * Iranian mobile number. Accepts Persian/Arabic digits, spaces, dashes,
 * `+98`, `0098`, `98` and a missing leading zero.
 */
export function normalizeIranMobile(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = toEnglishDigits(input).replace(/[\s\-().]/g, '');
  if (s.startsWith('+98')) s = '0' + s.slice(3);
  else if (s.startsWith('0098')) s = '0' + s.slice(4);
  else if (s.startsWith('98') && s.length === 12) s = '0' + s.slice(2);
  else if (s.startsWith('9') && s.length === 10) s = '0' + s;
  return CANONICAL.test(s) ? s : null;
}

/** Masks a canonical mobile for logs and watermarks shown to others: 0912***4567 */
export function maskMobile(mobile: string): string {
  if (mobile.length < 8) return '***';
  return `${mobile.slice(0, 4)}***${mobile.slice(-4)}`;
}
