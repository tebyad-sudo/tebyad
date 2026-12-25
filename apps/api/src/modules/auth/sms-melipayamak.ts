import type { SmsProvider } from './sms.js';
import { postForm } from './sms-http.js';

export interface MelipayamakConfig {
  username: string;
  password: string;
  /** Pattern (shared service line) id approved in the panel, with one variable for the code. */
  otpBodyId: string;
  /** Dedicated line for service texts. */
  from: string;
  baseUrl: string;
  timeoutMs: number;
}

/**
 * Melipayamak / Payamak Panel REST (DEC-064). OTP = `BaseServiceNumber` (approved
 * pattern, variables `;`-separated in `text`); service texts = `SendSMS`.
 * Success = `RetStatus == 1`.
 */
export class MelipayamakSms implements SmsProvider {
  readonly name = 'melipayamak';

  constructor(private readonly cfg: MelipayamakConfig) {}

  private async call(method: string, form: Record<string, string>) {
    const url = `${this.cfg.baseUrl.replace(/\/+$/, '')}/api/SendSMS/${method}`;
    const { status, json } = await postForm(url, { username: this.cfg.username, password: this.cfg.password, ...form }, this.cfg.timeoutMs);
    const ret = (json as { RetStatus?: number } | null)?.RetStatus;
    if (ret !== 1) throw new Error(`melipayamak ${method} failed: HTTP ${status}, RetStatus ${ret ?? 'none'}`);
  }

  sendOtp(mobile: string, code: string): Promise<void> {
    return this.call('BaseServiceNumber', { to: mobile, bodyId: this.cfg.otpBodyId, text: code });
  }

  sendText(mobile: string, text: string): Promise<void> {
    return this.call('SendSMS', { to: mobile, from: this.cfg.from, text, isFlash: 'false' });
  }
}
