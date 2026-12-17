import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ENV, type Env } from '../../config/env.js';

/**
 * Payment gateway behind an interface (DEC-050: Iranian gateway, provider not
 * chosen yet). A real adapter (Zarinpal, IDPay, Sep, …) implements these two
 * calls; nothing else in the app knows which provider is used.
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
  abstract verify(input: { authority: string; amountRial: bigint; query: Record<string, string> }): Promise<
    { ok: true; refId: string; raw: unknown } | { ok: false; reason: string; raw: unknown }
  >;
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
    if (input.query['status'] !== 'OK') return { ok: false as const, reason: 'cancelled_by_user', raw: input.query };
    return { ok: true as const, refId: `REF-${input.authority.slice(5, 13)}`, raw: { amountRial: input.amountRial.toString() } };
  }
}

export const gatewayProvider = {
  provide: PaymentGateway,
  inject: [ENV],
  useFactory: (env: Env): PaymentGateway => {
    switch (env.PAYMENT_GATEWAY) {
      case 'fake':
        return new FakeGateway();
    }
  },
};
