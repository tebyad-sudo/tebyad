import { Logger } from '@nestjs/common';
import { PaymentGateway } from './gateway.js';

export interface ZarinpalConfig {
  merchantId: string;
  /** https://payment.zarinpal.com (production) or https://sandbox.zarinpal.com */
  apiBase: string;
  /** https://www.zarinpal.com (production) or https://sandbox.zarinpal.com */
  payBase: string;
  timeoutMs: number;
}

export const ZARINPAL_HOSTS = {
  production: { apiBase: 'https://payment.zarinpal.com', payBase: 'https://www.zarinpal.com' },
  sandbox: { apiBase: 'https://sandbox.zarinpal.com', payBase: 'https://sandbox.zarinpal.com' },
} as const;

interface ZarinpalResponse {
  data?: { code?: number; message?: string; authority?: string; ref_id?: number | string; card_pan?: string; card_hash?: string; fee?: number } | unknown[];
  errors?: { code?: number; message?: string } | unknown[];
}

/**
 * Verify codes that prove there is no money for this authority: -51 payment not successful,
 * -53 other merchant's session, -54 invalid authority, -55 transaction not found.
 * Everything else (-9…-19 our terminal or request, -50 amount mismatch, -52 unexpected error,
 * unknown codes) is not proof, so the payment stays open and is asked again.
 */
const NO_MONEY_CODES = new Set([-51, -53, -54, -55]);

/**
 * Zarinpal REST v4 (DEC-063). Amounts are sent in Rial (`currency: "IRR"`).
 *
 *   request  POST {api}/pg/v4/payment/request.json → data.code 100 + data.authority
 *   redirect {pay}/pg/StartPay/{authority}
 *   callback ?Authority=…&Status=OK|NOK (browser, untrusted)
 *   verify   POST {api}/pg/v4/payment/verify.json → data.code 100 (verified now) or 101 (already verified)
 *
 * Only verify() decides; the amount sent to verify is the one stored on our payment row.
 */
export class ZarinpalGateway extends PaymentGateway {
  readonly name = 'zarinpal';
  private readonly logger = new Logger('Zarinpal');

  constructor(private readonly cfg: ZarinpalConfig) {
    super();
  }

  private async post(path: string, body: Record<string, unknown>): Promise<ZarinpalResponse> {
    const res = await fetch(`${this.cfg.apiBase.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.cfg.timeoutMs),
    });
    // Zarinpal answers errors with 4xx and a JSON body; keep the body for the reason.
    const text = await res.text();
    try {
      return JSON.parse(text) as ZarinpalResponse;
    } catch {
      throw new Error(`zarinpal ${path}: HTTP ${res.status}, not JSON`);
    }
  }

  private static data(r: ZarinpalResponse) {
    return r.data && !Array.isArray(r.data) ? r.data : null;
  }

  private static errorCode(r: ZarinpalResponse): number | undefined {
    const e = r.errors;
    if (!e || Array.isArray(e)) return undefined;
    return e.code;
  }

  async request(input: { paymentId: string; amountRial: bigint; description: string; callbackUrl: string; mobile: string }) {
    const r = await this.post('/pg/v4/payment/request.json', {
      merchant_id: this.cfg.merchantId,
      amount: Number(input.amountRial),
      currency: 'IRR',
      callback_url: input.callbackUrl,
      description: input.description,
      metadata: { mobile: input.mobile, order_id: input.paymentId },
    });
    const d = ZarinpalGateway.data(r);
    if (d?.code !== 100 || !d.authority) {
      throw new Error(`zarinpal request refused: code ${d?.code ?? ZarinpalGateway.errorCode(r) ?? 'unknown'}`);
    }
    return { authority: d.authority, redirectUrl: `${this.cfg.payBase.replace(/\/+$/, '')}/pg/StartPay/${encodeURIComponent(d.authority)}` };
  }

  async verify(input: { authority: string; amountRial: bigint; query: Record<string, string> }) {
    const status = input.query['Status'] ?? input.query['status'];
    if (status !== 'OK') return { ok: false as const, final: true, reason: 'cancelled_by_user', raw: { status } };
    return this.inquire(input);
  }

  async inquire(input: { authority: string; amountRial: bigint }) {
    const r = await this.post('/pg/v4/payment/verify.json', {
      merchant_id: this.cfg.merchantId,
      amount: Number(input.amountRial),
      authority: input.authority,
    });
    const d = ZarinpalGateway.data(r);
    if (d && (d.code === 100 || d.code === 101) && d.ref_id !== undefined) {
      // card_hash identifies the card without the number; card_pan is masked by Zarinpal.
      return { ok: true as const, refId: String(d.ref_id), raw: { code: d.code, cardPan: d.card_pan ?? null, fee: d.fee ?? null } };
    }
    const code = d?.code ?? ZarinpalGateway.errorCode(r);
    this.logger.warn(`verify failed for ${input.authority.slice(0, 12)}…: code ${code ?? 'unknown'}`);
    return { ok: false as const, final: code !== undefined && NO_MONEY_CODES.has(code), reason: `zarinpal_${code ?? 'unknown'}`, raw: { code } };
  }
}
