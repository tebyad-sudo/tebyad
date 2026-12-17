import { z } from 'zod';

/**
 * All runtime configuration comes from environment variables, validated once at
 * startup. Never commit real values: copy `.env.example` to `.env` locally.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url(),
  /** Secret used to HMAC OTP codes and session tokens before storing them. */
  AUTH_PEPPER: z.string().min(32, 'AUTH_PEPPER must be at least 32 characters'),
  /** Comma separated list, first one is tried first: "console" or real adapters later. */
  SMS_PROVIDERS: z.string().default('console'),
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(120),
  OTP_MAX_VERIFY_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().nonnegative().default(60),
  OTP_MAX_PER_HOUR: z.coerce.number().int().positive().default(5),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  /** DEC-011 */
  MAX_CONCURRENT_SESSIONS: z.coerce.number().int().positive().default(2),
  /** DEC-010 */
  TRIAL_DAYS: z.coerce.number().int().nonnegative().default(3),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.SMS_PROVIDERS.split(',').includes('console')) {
    throw new Error('SMS_PROVIDERS must not include "console" in production');
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');
