import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

/**
 * `final: true`  = the gateway clearly says there is no money for this payment.
 * `final: false` = no clear answer (temporary error, our configuration, amount mismatch):
 *                  the payment must stay open and be asked again, never be failed.
 */
export type GatewayAnswer = { ok: true; refId: string; raw: unknown } | { ok: false; final: boolean; reason: string; raw: unknown };

/**
 * Payment gateway behind an interface (DEC-050). The chosen provider is Zarinpal
 * (DEC-063, `zarinpal.ts`); another adapter only implements these two calls and
 * nothing else in the app knows which provider is used.
 *
 * Flow: request() → user is redirected to `redirectUrl` → gateway redirects the
 * browser back to our callback with its own query params → verify() asks the
 * gateway server-to-server whether the money really arrived. Only verify() is trusted.
 */
export abstract class PaymentGateway {
  abstract readonly name: string;
  abstract request(input: { paymentId: string; amountRial: bigint; description: string; callbackUrl: string; mobile: string }): Promise<{
    authority: string;
    redirectUrl: string;
  }>;
  /** After the browser came back with `query`. */
  abstract verify(input: { authority: string; amountRial: bigint; query: Record<string, string> }): Promise<GatewayAnswer>;
  /** Same server-to-server question without a browser callback (closed tab, earlier timeout). */
  abstract inquire(input: { authority: string; amountRial: bigint }): Promise<GatewayAnswer>;
}

/**
 * Development/test gateway. Redirects straight back to the callback; the test or
 * developer chooses the outcome with `status=OK` or `status=NOK`. Refused in production (env.ts).
 */
@Injectable()
export class FakeGateway extends PaymentGateway {
  readonly name = 'fake';

  async request(input: { amountRial: bigint; callbackUrl: string }) {
    const authority = `FAKE-${randomBytes(12).toString('hex')}`;
    const url = new URL(input.callbackUrl);
    url.searchParams.set('authority', authority);
    url.searchParams.set('status', 'OK');
    return { authority, redirectUrl: url.toString() };
  }

  async verify(input: { authority: string; amountRial: bigint; query: Record<string, string> }) {
    if (input.query['status'] !== 'OK') return { ok: false as const, final: true, reason: 'cancelled_by_user', raw: input.query };
    return { ok: true as const, refId: `REF-${input.authority.slice(5, 13)}`, raw: { amountRial: input.amountRial.toString() } };
  }

  /** The fake gateway only knows what the callback says, so without one nothing was paid. */
  async inquire() {
    return { ok: false as const, final: true, reason: 'fake_no_callback', raw: null };
  }
}
