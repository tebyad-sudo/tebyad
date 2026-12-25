import { ENV, type Env } from '../../config/env.js';
import { FakeGateway, PaymentGateway } from './gateway.js';
import { ZARINPAL_HOSTS, ZarinpalGateway } from './zarinpal.js';

/** Picks the adapter from PAYMENT_GATEWAY (fake is refused in production by env.ts). */
export const gatewayProvider = {
  provide: PaymentGateway,
  inject: [ENV],
  useFactory: (env: Env): PaymentGateway => {
    switch (env.PAYMENT_GATEWAY) {
      case 'fake':
        return new FakeGateway();
      case 'zarinpal': {
        const hosts = env.ZARINPAL_SANDBOX ? ZARINPAL_HOSTS.sandbox : ZARINPAL_HOSTS.production;
        return new ZarinpalGateway({
          merchantId: env.ZARINPAL_MERCHANT_ID ?? '',
          apiBase: env.ZARINPAL_API_BASE ?? hosts.apiBase,
          payBase: env.ZARINPAL_PAY_BASE ?? hosts.payBase,
          timeoutMs: env.PAYMENT_GATEWAY_TIMEOUT_MS,
        });
      }
    }
  },
};
