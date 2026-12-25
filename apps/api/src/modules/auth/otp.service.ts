import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env.js';
import { hmac, randomOtpCode, safeEqualHex } from '../../common/crypto.js';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { otpRequests } from '../../db/schema/index.js';
import { SmsSender } from './sms.js';

@Injectable()
export class OtpService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly sms: SmsSender,
  ) {}

  /** Sends a new code, enforcing a resend cooldown and an hourly cap per mobile. */
  async request(mobile: string, ip: string | null) {
    const now = Date.now();
    const recent = await this.db
      .select({ createdAt: otpRequests.createdAt })
      .from(otpRequests)
      .where(and(eq(otpRequests.mobile, mobile), gt(otpRequests.createdAt, new Date(now - 60 * 60 * 1000))))
      .orderBy(desc(otpRequests.createdAt));

    const cooldownMs = this.env.OTP_RESEND_COOLDOWN_SECONDS * 1000;
    const last = recent[0];
    if (last && now - last.createdAt.getTime() < cooldownMs) {
      const retryAfter = Math.ceil((cooldownMs - (now - last.createdAt.getTime())) / 1000);
      throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'OTP_COOLDOWN', `لطفاً ${retryAfter} ثانیه دیگر دوباره تلاش کنید`, {
        retryAfterSeconds: retryAfter,
      });
    }
    if (recent.length >= this.env.OTP_MAX_PER_HOUR) {
      throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'OTP_HOURLY_LIMIT', 'تعداد درخواست کد بیش از حد مجاز است. بعداً تلاش کنید');
    }

    const code = randomOtpCode();
    const [row] = await this.db
      .insert(otpRequests)
      .values({
        mobile,
        codeHash: hmac(this.env.AUTH_PEPPER, `${mobile}:${code}`),
        expiresAt: new Date(now + this.env.OTP_TTL_SECONDS * 1000),
        ip,
      })
      .returning({ id: otpRequests.id });

    const provider = await this.sms.sendOtp(mobile, code);
    await this.db.update(otpRequests).set({ provider }).where(eq(otpRequests.id, row!.id));

    return { expiresInSeconds: this.env.OTP_TTL_SECONDS, resendInSeconds: this.env.OTP_RESEND_COOLDOWN_SECONDS };
  }

  /** Verifies and consumes the latest valid code. Throws ApiError on failure. */
  async verify(mobile: string, code: string): Promise<void> {
    const [otp] = await this.db
      .select()
      .from(otpRequests)
      .where(and(eq(otpRequests.mobile, mobile), isNull(otpRequests.consumedAt), gt(otpRequests.expiresAt, new Date())))
      .orderBy(desc(otpRequests.createdAt))
      .limit(1);

    if (!otp) throw new ApiError(HttpStatus.BAD_REQUEST, 'OTP_EXPIRED', 'کد تأیید منقضی شده است. دوباره درخواست دهید');
    // Count the attempt before comparing, in one statement: parallel guesses each take one of
    // the allowed attempts instead of all reading the same counter.
    const counted = await this.db
      .update(otpRequests)
      .set({ verifyAttempts: sql`${otpRequests.verifyAttempts} + 1` })
      .where(and(eq(otpRequests.id, otp.id), lt(otpRequests.verifyAttempts, this.env.OTP_MAX_VERIFY_ATTEMPTS)))
      .returning({ id: otpRequests.id });
    if (counted.length === 0) {
      throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'OTP_TOO_MANY_ATTEMPTS', 'تعداد تلاش‌ها بیش از حد مجاز است. کد جدید درخواست دهید');
    }

    const ok = safeEqualHex(otp.codeHash, hmac(this.env.AUTH_PEPPER, `${mobile}:${code}`));
    if (!ok) throw new ApiError(HttpStatus.BAD_REQUEST, 'OTP_INVALID', 'کد تأیید اشتباه است');

    // Consume atomically: a second concurrent verify with the same code loses.
    const consumed = await this.db
      .update(otpRequests)
      .set({ consumedAt: new Date() })
      .where(and(eq(otpRequests.id, otp.id), isNull(otpRequests.consumedAt)))
      .returning({ id: otpRequests.id });
    if (consumed.length === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'OTP_EXPIRED', 'کد تأیید قبلاً استفاده شده است');
  }
}
