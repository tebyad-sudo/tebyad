import { Inject, Injectable, Logger } from '@nestjs/common';
import { maskMobile } from '@tebyad/shared';
import { ENV, type Env } from '../../config/env.js';
import { KavenegarSms } from './sms-kavenegar.js';
import { MelipayamakSms } from './sms-melipayamak.js';

/**
 * Every SMS provider sits behind this interface (architecture rows 13-14).
 * Adapters: Kavenegar and Melipayamak (DEC-064); list them in SMS_PROVIDERS in
 * the order to try, e.g. `kavenegar,melipayamak`.
 */
export interface SmsProvider {
  readonly name: string;
  sendOtp(mobile: string, code: string): Promise<void>;
  /** Service messages (ticket answered, subscription ending). Short Persian text. */
  sendText(mobile: string, text: string): Promise<void>;
}

/** Development only: prints the code to the server log. Refused in production by env validation. */
export class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console';
  private readonly logger = new Logger('ConsoleSms');
  /** Last code per mobile, readable by e2e tests. */
  static readonly outbox = new Map<string, string>();
  /** Last service text per mobile, readable by e2e tests. */
  static readonly texts = new Map<string, string>();

  async sendOtp(mobile: string, code: string): Promise<void> {
    ConsoleSmsProvider.outbox.set(mobile, code);
    this.logger.log(`OTP for ${maskMobile(mobile)}: ${code}`);
  }

  async sendText(mobile: string, text: string): Promise<void> {
    ConsoleSmsProvider.texts.set(mobile, text);
    this.logger.log(`SMS to ${maskMobile(mobile)}: ${text}`);
  }
}

export const SMS_PROVIDERS = Symbol('SMS_PROVIDERS');

function required(v: string | undefined, name: string): string {
  if (!v) throw new Error(`${name} is required for this SMS provider`);
  return v;
}

export function createSmsProviders(env: Env): SmsProvider[] {
  return env.SMS_PROVIDERS.split(',')
    .map((n) => n.trim())
    .filter(Boolean)
    .map((name) => {
      switch (name) {
        case 'console':
          return new ConsoleSmsProvider();
        case 'kavenegar':
          return new KavenegarSms({
            apiKey: required(env.KAVENEGAR_API_KEY, 'KAVENEGAR_API_KEY'),
            otpTemplate: required(env.KAVENEGAR_OTP_TEMPLATE, 'KAVENEGAR_OTP_TEMPLATE'),
            sender: env.KAVENEGAR_SENDER,
            baseUrl: env.KAVENEGAR_BASE_URL,
            timeoutMs: env.SMS_TIMEOUT_MS,
          });
        case 'melipayamak':
          return new MelipayamakSms({
            username: required(env.MELIPAYAMAK_USERNAME, 'MELIPAYAMAK_USERNAME'),
            password: required(env.MELIPAYAMAK_PASSWORD, 'MELIPAYAMAK_PASSWORD'),
            otpBodyId: required(env.MELIPAYAMAK_OTP_BODY_ID, 'MELIPAYAMAK_OTP_BODY_ID'),
            from: env.MELIPAYAMAK_FROM ?? '',
            baseUrl: env.MELIPAYAMAK_BASE_URL,
            timeoutMs: env.SMS_TIMEOUT_MS,
          });
        default:
          throw new Error(`Unknown SMS provider "${name}"`);
      }
    });
}

/** Tries providers in order so one provider outage does not block logins. */
@Injectable()
export class SmsSender {
  private readonly logger = new Logger(SmsSender.name);

  constructor(@Inject(SMS_PROVIDERS) private readonly providers: SmsProvider[]) {}

  /** Returns the name of the provider that accepted the message. */
  sendOtp(mobile: string, code: string): Promise<string> {
    return this.withFailover(mobile, (p) => p.sendOtp(mobile, code));
  }

  sendText(mobile: string, text: string): Promise<string> {
    return this.withFailover(mobile, (p) => p.sendText(mobile, text));
  }

  private async withFailover(mobile: string, send: (p: SmsProvider) => Promise<void>): Promise<string> {
    let lastError: unknown;
    for (const p of this.providers) {
      try {
        await send(p);
        return p.name;
      } catch (err) {
        lastError = err;
        this.logger.warn(`SMS provider ${p.name} failed for ${maskMobile(mobile)}: ${String(err)}`);
      }
    }
    throw lastError ?? new Error('No SMS provider configured');
  }
}

export const smsProvidersFactory = {
  provide: SMS_PROVIDERS,
  inject: [ENV],
  useFactory: createSmsProviders,
};
