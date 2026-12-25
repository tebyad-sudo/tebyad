import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SmsSender } from './sms.js';
import { KavenegarSms } from './sms-kavenegar.js';
import { MelipayamakSms } from './sms-melipayamak.js';

// Fake providers only; mobiles are in the fake 0999 range.
const MOBILE = '09990001122';
const KEY = 'SECRET-KAVENEGAR-KEY';
const seen: { path: string; form: URLSearchParams }[] = [];
let kavenegarStatus = 200;

function start(): Promise<Server> {
  const s = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      seen.push({ path: req.url ?? '', form: new URLSearchParams(raw) });
      res.setHeader('Content-Type', 'application/json');
      if (req.url?.startsWith('/v1/')) res.end(JSON.stringify({ return: { status: kavenegarStatus, message: 'x' }, entries: [] }));
      else if (req.url?.startsWith('/api/SendSMS/')) res.end(JSON.stringify({ Value: '1234567890123456789', RetStatus: 1, StrRetStatus: 'Ok' }));
      else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r(s)));
}

describe('Iranian SMS adapters (fake server)', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = await start();
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  const kave = () => new KavenegarSms({ apiKey: KEY, otpTemplate: 'tebyad-otp', sender: '10004346', baseUrl: base, timeoutMs: 2000 });
  const meli = () => new MelipayamakSms({ username: 'u', password: 'p', otpBodyId: '12345', from: '50004001', baseUrl: base, timeoutMs: 2000 });

  it('Kavenegar: OTP via verify/lookup with the template, texts via sms/send', async () => {
    await kave().sendOtp(MOBILE, '48213');
    const otp = seen.at(-1)!;
    expect(otp.path).toBe(`/v1/${KEY}/verify/lookup.json`);
    expect(Object.fromEntries(otp.form)).toEqual({ receptor: MOBILE, token: '48213', template: 'tebyad-otp' });
    await kave().sendText(MOBILE, 'پاسخ تیکت شما ثبت شد');
    expect(seen.at(-1)!.path).toBe(`/v1/${KEY}/sms/send.json`);
    expect(seen.at(-1)!.form.get('message')).toBe('پاسخ تیکت شما ثبت شد');
  });

  it('Melipayamak: OTP via the approved pattern, texts via SendSMS', async () => {
    await meli().sendOtp(MOBILE, '48213');
    expect(seen.at(-1)!.path).toBe('/api/SendSMS/BaseServiceNumber');
    expect(Object.fromEntries(seen.at(-1)!.form)).toEqual({ username: 'u', password: 'p', to: MOBILE, bodyId: '12345', text: '48213' });
    await meli().sendText(MOBILE, 'متن');
    expect(seen.at(-1)!.path).toBe('/api/SendSMS/SendSMS');
  });

  it('fails over to the next provider and never logs the API key', async () => {
    kavenegarStatus = 418;
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const used = await new SmsSender([kave(), meli()]).sendOtp(MOBILE, '11111');
    expect(used).toBe('melipayamak');
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('kavenegar');
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain(MOBILE);
    warn.mockRestore();
    kavenegarStatus = 200;
  });

  it('a provider that does not answer in time counts as failed', async () => {
    const slow = new KavenegarSms({ apiKey: KEY, otpTemplate: 't', baseUrl: 'http://10.255.255.1', timeoutMs: 1000 });
    await expect(slow.sendOtp(MOBILE, '1')).rejects.toThrow();
  });
});
