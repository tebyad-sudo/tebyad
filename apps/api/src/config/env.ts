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
  /** Kavenegar (DEC-064): API key and the verify template (with %token). Secrets: server .env only. */
  KAVENEGAR_API_KEY: z.string().optional().or(z.literal('').transform(() => undefined)),
  KAVENEGAR_OTP_TEMPLATE: z.string().optional().or(z.literal('').transform(() => undefined)),
  KAVENEGAR_SENDER: z.string().optional().or(z.literal('').transform(() => undefined)),
  KAVENEGAR_BASE_URL: z.string().url().default('https://api.kavenegar.com'),
  /** Melipayamak (DEC-064): panel user, password, approved OTP pattern id, line for service texts. */
  MELIPAYAMAK_USERNAME: z.string().optional().or(z.literal('').transform(() => undefined)),
  MELIPAYAMAK_PASSWORD: z.string().optional().or(z.literal('').transform(() => undefined)),
  MELIPAYAMAK_OTP_BODY_ID: z.string().optional().or(z.literal('').transform(() => undefined)),
  MELIPAYAMAK_FROM: z.string().optional().or(z.literal('').transform(() => undefined)),
  MELIPAYAMAK_BASE_URL: z.string().url().default('https://rest.payamak-panel.com'),
  SMS_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30_000).default(8000),
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(120),
  OTP_MAX_VERIFY_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().nonnegative().default(60),
  OTP_MAX_PER_HOUR: z.coerce.number().int().positive().default(5),
  /** Code checks per minute per IP. Not too low: mobile operators put many users behind one IP. */
  OTP_VERIFY_PER_IP_PER_MINUTE: z.coerce.number().int().positive().default(60),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  /** DEC-011 */
  MAX_CONCURRENT_SESSIONS: z.coerce.number().int().positive().default(2),
  /** DEC-010 */
  TRIAL_DAYS: z.coerce.number().int().nonnegative().default(3),
  /** Send the session cookie over HTTPS only. Empty = on when WEB_ORIGIN is https. */
  COOKIE_SECURE: z
    .enum(['true', 'false', ''])
    .default('')
    .transform((v) => (v === '' ? undefined : v === 'true')),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  /** OpenAI-compatible embedding server (bge-m3, 1024 dims). Empty = keyword search only. */
  EMBEDDING_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  EMBEDDING_MODEL: z.string().default('bge-m3'),
  /**
   * AI assistant LLM (architecture rows 7 and 9, provider open: Q-032). Any OpenAI-compatible
   * chat server, with or without `/v1` at the end (common/openai-url.ts). Empty LLM_BASE_URL = assistant off (503 ASSISTANT_DISABLED).
   */
  LLM_BASE_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  LLM_API_KEY: z.string().optional().or(z.literal('').transform(() => undefined)),
  LLM_MODEL: z.string().default('gpt-4o-mini'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  /** Questions per user per Tehran calendar day (Q-012 open). */
  ASSISTANT_DAILY_LIMIT: z.coerce.number().int().min(1).default(20),
  /** Passages sent to the LLM per question (cost vs. recall). */
  ASSISTANT_MAX_PASSAGES: z.coerce.number().int().min(1).max(20).default(6),
  /** Below this many answers a question shows "not enough data" instead of % correct (DEC-030, open Q). */
  EXAM_STATS_MIN_ANSWERS: z.coerce.number().int().min(1).default(20),
  /** See modules/jobs/jobs.service.ts */
  JOBS_MODE: z.enum(['worker', 'send', 'off']).default('send'),
  /** Requests per minute per IP across the API. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  /**
   * Admin roles that must pass a TOTP second factor (TASK-019). Comma separated;
   * empty = no MFA. Default: every admin role.
   */
  ADMIN_MFA_ROLES: z
    .string()
    .default('super_admin,tech_admin,finance_admin,content_admin,ads_admin,support_agent')
    .transform((v) => new Set(v.split(',').map((r) => r.trim()).filter(Boolean))),
  /** An admin session must repeat the TOTP check after this many hours. */
  ADMIN_MFA_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(12),
  /** "postgres" = shared between API instances (default); "memory" = per process (single instance only). */
  RATE_LIMIT_STORE: z.enum(['postgres', 'memory']).default('postgres'),
  /** Root folder of LocalDiskStorage (uploaded media, flashcard images, certificates). */
  STORAGE_DIR: z.string().default('./data/storage'),
  /** Payment gateway adapter (DEC-050, provider still open). "fake" is refused in production. */
  PAYMENT_GATEWAY: z.enum(['fake', 'zarinpal']).default('fake'),
  /** Zarinpal merchant id (36 chars), from the Zarinpal panel (DEC-063). Required when PAYMENT_GATEWAY=zarinpal in production. */
  ZARINPAL_MERCHANT_ID: z.string().optional().or(z.literal('').transform(() => undefined)),
  /** true = sandbox.zarinpal.com (no real money). */
  ZARINPAL_SANDBOX: z
    .enum(['true', 'false', ''])
    .default('false')
    .transform((v) => v === 'true'),
  /** Overrides for tests or a proxy; normally empty. */
  ZARINPAL_API_BASE: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  ZARINPAL_PAY_BASE: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  PAYMENT_GATEWAY_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),
  /** Unpaid gateway payments are cancelled after this many minutes (releases discount uses). */
  PAYMENT_PENDING_TTL_MINUTES: z.coerce.number().int().positive().default(30),
  WALLET_TOPUP_MIN_RIAL: z.coerce.bigint().positive().default(100_000n),
  /** Default upper limit for one top-up; empty = no limit (DEC-070). Editable in the admin settings. */
  WALLET_TOPUP_MAX_RIAL: z.coerce.bigint().positive().optional().or(z.literal('').transform(() => undefined)),
  /** Wallet gift for completing the profile (DEC-052). 0 = off until the owner sets the amount. */
  PROFILE_GIFT_RIAL: z.coerce.bigint().nonnegative().default(0n),
  /** HLS playback links (DEC-043) expire after this; the player asks for a new one. */
  HLS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(7200),
  /**
   * Shared with Nginx (`secure_link_md5`) so it can serve HLS playlists and segments
   * straight from disk (TASK-017). 32+ random chars; required in production.
   * Empty in development/test = derived from AUTH_PEPPER (API-only serving).
   */
  HLS_LINK_SECRET: z.string().min(32).optional().or(z.literal('').transform(() => undefined)),
  /** Comma-separated output heights for HLS renditions. */
  VIDEO_RENDITIONS: z.string().regex(/^\d{3,4}(,\d{3,4})*$/).default('720'),
  /** A video counts as watched when this share of its length was actually played (DEC-042, open). */
  VIDEO_COMPLETE_RATIO: z.coerce.number().min(0.5).max(1).default(0.95),
  /** Retaken quizzes: which attempt counts for the certificate (Q-010, default best). */
  CERTIFICATE_ATTEMPT_POLICY: z.enum(['best', 'last']).default('best'),
  /** Offline clinical library locks itself when the device has not synced for this many days (TASK-003). */
  OFFLINE_MAX_DAYS: z.coerce.number().int().min(1).max(60).default(14),
  /** GlitchTip (Sentry-compatible) DSN for API, worker and browser errors. Empty = logs only. */
  ERROR_TRACKER_DSN: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  /** /api/health/ready returns 503 above this many queued jobs in total. */
  HEALTH_MAX_QUEUE_BACKLOG: z.coerce.number().int().min(1).default(5000),
  /** Postgres connections per API/worker process. Sum over processes must stay below max_connections. */
  DB_POOL_MAX: z.coerce.number().int().min(2).max(200).default(20),
  /** Shown in error reports and /api/health; set by the deploy (e.g. git tag). */
  APP_RELEASE: z.string().max(100).default('dev'),
  /** Web Push (VAPID). Generate once with `npx web-push generate-vapid-keys`. Empty = push off. */
  VAPID_PUBLIC_KEY: z.string().optional().or(z.literal('').transform(() => undefined)),
  VAPID_PRIVATE_KEY: z.string().optional().or(z.literal('').transform(() => undefined)),
  /** Contact for push services, e.g. mailto:tech@example.com or https://tebyad.example */
  VAPID_SUBJECT: z.string().default('mailto:admin@localhost'),
  /** Gotenberg server for certificate PDFs. Empty = certificates are issued without PDF until configured. */
  GOTENBERG_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
});

export type Env = Omit<z.infer<typeof envSchema>, 'COOKIE_SECURE'> & { COOKIE_SECURE: boolean };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.SMS_PROVIDERS.split(',').includes('console')) {
    throw new Error('SMS_PROVIDERS must not include "console" in production');
  }
  if (parsed.data.PAYMENT_GATEWAY === 'zarinpal' && parsed.data.NODE_ENV === 'production' && !parsed.data.ZARINPAL_MERCHANT_ID) {
    throw new Error('ZARINPAL_MERCHANT_ID is required when PAYMENT_GATEWAY=zarinpal');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.PAYMENT_GATEWAY === 'fake') {
    throw new Error('PAYMENT_GATEWAY must not be "fake" in production');
  }
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.HLS_LINK_SECRET) {
    throw new Error('HLS_LINK_SECRET is required in production (shared with Nginx secure_link)');
  }
  const https = parsed.data.WEB_ORIGIN.startsWith('https://');
  if (parsed.data.NODE_ENV === 'production' && https && parsed.data.COOKIE_SECURE === false) {
    throw new Error('COOKIE_SECURE must not be false in production when WEB_ORIGIN is https');
  }
  return { ...parsed.data, COOKIE_SECURE: parsed.data.COOKIE_SECURE ?? https };
}

export const ENV = Symbol('ENV');
