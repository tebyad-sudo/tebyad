import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, newRecoveryCodes, otpauthUri, SecretBox, totpCode, verifyTotp } from './totp.js';

// RFC 4226 Appendix D test vectors (secret "12345678901234567890").
const RFC_SECRET = Buffer.from('12345678901234567890');
const RFC_HOTP = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];

describe('totp', () => {
  it('matches RFC 4226 HOTP vectors', () => {
    RFC_HOTP.forEach((code, i) => expect(hotp(RFC_SECRET, i)).toBe(code));
  });

  it('matches RFC 6238 SHA-1 vector at T=59s (last 6 digits)', () => {
    expect(totpCode(base32Encode(RFC_SECRET), 59_000)).toBe('287082');
  });

  it('base32 round-trips', () => {
    const b = Buffer.from('any bytes here!!');
    expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
  });

  it('accepts ±1 step, refuses replay and garbage', () => {
    const secret = base32Encode(RFC_SECRET);
    const t = 1_700_000_000_000;
    const prev = totpCode(secret, t - 30_000);
    const step = verifyTotp(secret, prev, null, t);
    expect(step).not.toBeNull();
    expect(verifyTotp(secret, prev, step, t)).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, t - 90_000), null, t)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', null, t)).toBeNull();
  });

  it('seals and opens secrets; tampering is detected', () => {
    const box = new SecretBox('x'.repeat(40), 'admin-totp');
    const sealed = box.seal('JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.open(sealed)).toBe('JBSWY3DPEHPK3PXP');
    const parts = sealed.split('.');
    parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith('A') ? 'BB' : 'AA');
    expect(() => box.open(parts.join('.'))).toThrow();
    expect(() => new SecretBox('y'.repeat(40), 'admin-totp').open(sealed)).toThrow();
  });

  it('builds otpauth URIs and unique recovery codes', () => {
    expect(otpauthUri('ABC', '09990000000')).toMatch(/^otpauth:\/\/totp\/Tebyad%3A09990000000\?secret=ABC&issuer=Tebyad/);
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    codes.forEach((c) => expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/));
  });
});
