import { describe, expect, it } from 'vitest';
import { parseDsn, scrub, SentryEnvelopeReporter } from './error-reporter.js';

describe('error reporter', () => {
  it('parses DSNs (with and without path prefix)', () => {
    expect(parseDsn('https://abc123@glitchtip.example.com/7')).toEqual({ url: 'https://glitchtip.example.com/api/7/envelope/', publicKey: 'abc123' });
    expect(parseDsn('http://k@host:8000/sub/3')).toEqual({ url: 'http://host:8000/sub/api/3/envelope/', publicKey: 'k' });
    expect(() => parseDsn('https://host/3')).toThrow();
  });

  it('masks mobile numbers and long numbers', () => {
    expect(scrub('user 09123456789 failed card 6037991234567890')).toBe('user [mobile] failed card [number]');
  });

  it('builds a minimal event without personal data', () => {
    const r = new SentryEnvelopeReporter('https://k@h/1', 'production', '0.3.0');
    const ev = r.buildEvent(new TypeError('boom for 09120000000'), { route: '/api/x/:id', method: 'GET' });
    expect(ev).toMatchObject({ level: 'error', environment: 'production', release: '0.3.0', transaction: 'GET /api/x/:id', platform: 'node' });
    expect(ev.exception.values[0]).toMatchObject({ type: 'TypeError', value: 'boom for [mobile]' });
    expect(ev.exception.values[0]!.stacktrace.frames!.length).toBeGreaterThan(0);
    expect(JSON.stringify(ev)).not.toMatch(/cookie|authorization|ip_address/i);
  });
});
