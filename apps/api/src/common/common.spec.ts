import { loadEnv } from '../config/env.js';
import { buildSearchColumns, htmlToText } from '../modules/clinical/search-text.js';
import { hmac, randomOtpCode, safeEqualHex } from './crypto.js';
import { deviceLabel } from './request-info.js';

const baseEnv = { DATABASE_URL: 'postgres://u:p@localhost:5432/db', AUTH_PEPPER: 'x'.repeat(32) };

describe('loadEnv', () => {
  it('applies business defaults (DEC-010, DEC-011)', () => {
    const env = loadEnv(baseEnv);
    expect(env.MAX_CONCURRENT_SESSIONS).toBe(2);
    expect(env.TRIAL_DAYS).toBe(3);
  });
  it('rejects a short pepper', () => {
    expect(() => loadEnv({ ...baseEnv, AUTH_PEPPER: 'short' })).toThrow(/AUTH_PEPPER/);
  });
  it('refuses the console SMS provider in production', () => {
    expect(() => loadEnv({ ...baseEnv, NODE_ENV: 'production' })).toThrow(/console/);
  });
});

describe('crypto helpers', () => {
  it('produces 5-digit codes and compares hashes safely', () => {
    expect(randomOtpCode()).toMatch(/^\d{5}$/);
    expect(safeEqualHex(hmac('p', 'a'), hmac('p', 'a'))).toBe(true);
    expect(safeEqualHex(hmac('p', 'a'), hmac('p', 'b'))).toBe(false);
  });
});

describe('deviceLabel', () => {
  it('describes common devices in Persian', () => {
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 14) Chrome/130')).toBe('اندروید - Chrome');
    expect(deviceLabel(undefined)).toBe('دستگاه نامشخص');
  });
});

describe('search text', () => {
  it('indexes title, summary and every section, normalized', () => {
    const cols = buildSearchColumns('فشار خون', 'خلاصه', [{ heading: 'درمان', html: '<p>داروي <b>اول</b></p>' }]);
    expect(cols.searchTitle).toBe('فشار خون');
    expect(cols.searchBody).toBe('خلاصه درمان داروی اول');
  });
  it('strips scripts and tags', () => {
    expect(htmlToText('<script>x()</script><p>a</p>').trim()).toBe('a');
  });
});
