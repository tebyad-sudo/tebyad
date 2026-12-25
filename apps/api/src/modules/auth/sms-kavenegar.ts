import type { SmsProvider } from './sms.js';
import { postForm } from './sms-http.js';

export interface KavenegarConfig {
  apiKey: string;
  /** Verify template name defined in the Kavenegar panel, with %token for the code. */
  otpTemplate: string;
  /** Sender line for service texts; empty = Kavenegar's default line. */
  sender?: string;
  baseUrl: string;
  timeoutMs: number;
}

/**
 * Kavenegar (DEC-064). OTP goes through `verify/lookup` (template messages are
 * delivered on the fast lane even to numbers that blocked ads); service texts
 * through `sms/send`. Success = `return.status == 200`; anything else throws so
 * SmsSender moves on to the next provider.
 */
export class KavenegarSms implements SmsProvider {
  readonly name = 'kavenegar';

  constructor(private readonly cfg: KavenegarConfig) {}

  private async call(method: string, form: Record<string, string>) {
    const url = `${this.cfg.baseUrl.replace(/\/+$/, '')}/v1/${encodeURIComponent(this.cfg.apiKey)}/${method}.json`;
    const { status, json } = await postForm(url, form, this.cfg.timeoutMs);
    const ret = (json as { return?: { status?: number } } | null)?.return;
    if (ret?.status !== 200) throw new Error(`kavenegar ${method} failed: HTTP ${status}, status ${ret?.status ?? 'none'}`);
  }

  sendOtp(mobile: string, code: string): Promise<void> {
    return this.call('verify/lookup', { receptor: mobile, token: code, template: this.cfg.otpTemplate });
  }

  sendText(mobile: string, text: string): Promise<void> {
    return this.call('sms/send', { receptor: mobile, message: text, ...(this.cfg.sender ? { sender: this.cfg.sender } : {}) });
  }
}
