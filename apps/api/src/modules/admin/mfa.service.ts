import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import { ENV, type Env } from '../../config/env.js';
import { hmac } from '../../common/crypto.js';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { adminMfa, sessions, users, userRoles } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { newRecoveryCodes, newTotpSecret, otpauthUri, SecretBox, verifyTotp } from './totp.js';

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const RECOVERY_RE = /^[a-z2-9]{4}-[a-z2-9]{4}$/;

/**
 * Admin second factor (TASK-019). Flow for the admin panel:
 *  1. `status` → enrolled? verified in this session?
 *  2. `enroll` → secret + QR (only while not confirmed)
 *  3. `confirm(code)` → enrollment done, 10 recovery codes shown once, session verified
 *  4. later sessions: `verify(code | recoveryCode)` → session verified for ADMIN_MFA_TTL_HOURS
 * Five wrong codes lock verification for 15 minutes.
 */
@Injectable()
export class MfaService {
  private readonly box: SecretBox;

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
  ) {
    this.box = new SecretBox(env.AUTH_PEPPER, 'admin-totp-secret');
  }

  private hashRecovery(code: string) {
    return hmac(this.env.AUTH_PEPPER, `mfa-recovery:${code}`);
  }

  /** Returns the admin's roles; non-admins get 403. */
  private async requireAdmin(userId: string) {
    const rows = await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId));
    if (rows.length === 0) throw new ApiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'به این بخش دسترسی ندارید');
    return rows.map((r) => r.role);
  }

  private async markSession(sessionId: string) {
    await this.db.update(sessions).set({ mfaVerifiedAt: new Date() }).where(eq(sessions.id, sessionId));
  }

  async status(userId: string, sessionId: string) {
    const roles = await this.requireAdmin(userId);
    const [m] = await this.db.select().from(adminMfa).where(eq(adminMfa.userId, userId)).limit(1);
    const [s] = await this.db.select({ at: sessions.mfaVerifiedAt }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    const fresh = !!s?.at && Date.now() - s.at.getTime() < this.env.ADMIN_MFA_TTL_HOURS * 3600_000;
    return {
      /** Whether any of this admin's roles needs the second factor (ADMIN_MFA_ROLES). */
      required: roles.some((r) => this.env.ADMIN_MFA_ROLES.has(r)),
      enrolled: !!m?.confirmedAt,
      sessionVerified: fresh,
      recoveryCodesLeft: m?.confirmedAt ? m.recoveryCodeHashes.length : 0,
      lockedUntil: m?.lockedUntil && m.lockedUntil > new Date() ? m.lockedUntil : null,
    };
  }

  async enroll(userId: string) {
    await this.requireAdmin(userId);
    const [existing] = await this.db.select().from(adminMfa).where(eq(adminMfa.userId, userId)).limit(1);
    if (existing?.confirmedAt) throw new ApiError(HttpStatus.CONFLICT, 'MFA_ALREADY_ENROLLED', 'ورود دومرحله‌ای قبلاً فعال شده است');
    const [u] = await this.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, userId)).limit(1);
    const secret = newTotpSecret();
    const secretEnc = this.box.seal(secret);
    await this.db
      .insert(adminMfa)
      .values({ userId, secretEnc })
      .onConflictDoUpdate({ target: adminMfa.userId, set: { secretEnc, failedAttempts: 0, lockedUntil: null, lastUsedStep: null } });
    const uri = otpauthUri(secret, u!.mobile);
    const qrSvg = await QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { secret, otpauthUri: uri, qrSvg };
  }

  async confirm(userId: string, sessionId: string, code: string, ip: string | null) {
    await this.requireAdmin(userId);
    const recoveryCodes = newRecoveryCodes();
    await this.db.transaction(async (tx) => {
      const [m] = await tx.select().from(adminMfa).where(eq(adminMfa.userId, userId)).for('update').limit(1);
      if (!m) throw new ApiError(HttpStatus.BAD_REQUEST, 'MFA_NOT_STARTED', 'ابتدا راه‌اندازی را شروع کنید');
      if (m.confirmedAt) throw new ApiError(HttpStatus.CONFLICT, 'MFA_ALREADY_ENROLLED', 'ورود دومرحله‌ای قبلاً فعال شده است');
      const step = verifyTotp(this.box.open(m.secretEnc), code, m.lastUsedStep);
      if (step === null) throw new ApiError(HttpStatus.BAD_REQUEST, 'MFA_CODE_INVALID', 'کد واردشده درست نیست');
      await tx
        .update(adminMfa)
        .set({ confirmedAt: new Date(), lastUsedStep: step, recoveryCodeHashes: recoveryCodes.map((c) => this.hashRecovery(c)) })
        .where(eq(adminMfa.userId, userId));
      await this.audit.log({ actorUserId: userId, action: 'mfa.enroll', entityType: 'user', entityId: userId, ip }, tx);
    });
    await this.markSession(sessionId);
    return { recoveryCodes };
  }

  async verify(userId: string, sessionId: string, code: string, ip: string | null) {
    await this.requireAdmin(userId);
    const input = code.trim().toLowerCase();
    const result = await this.db.transaction(async (tx) => {
      const [m] = await tx
        .select()
        .from(adminMfa)
        .where(and(eq(adminMfa.userId, userId), isNotNull(adminMfa.confirmedAt)))
        .for('update')
        .limit(1);
      if (!m) throw new ApiError(HttpStatus.BAD_REQUEST, 'MFA_NOT_ENROLLED', 'ورود دومرحله‌ای فعال نشده است');
      if (m.lockedUntil && m.lockedUntil > new Date()) {
        throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'MFA_LOCKED', 'به دلیل تلاش‌های ناموفق، چند دقیقه دیگر دوباره امتحان کنید', {
          lockedUntil: m.lockedUntil,
        });
      }
      if (RECOVERY_RE.test(input)) {
        const h = this.hashRecovery(input);
        if (m.recoveryCodeHashes.includes(h)) {
          await tx
            .update(adminMfa)
            .set({ recoveryCodeHashes: m.recoveryCodeHashes.filter((x) => x !== h), failedAttempts: 0, lockedUntil: null })
            .where(eq(adminMfa.userId, userId));
          await this.audit.log({ actorUserId: userId, action: 'mfa.recovery_code_used', entityType: 'user', entityId: userId, ip }, tx);
          return { ok: true as const, usedRecoveryCode: true };
        }
      } else {
        const step = verifyTotp(this.box.open(m.secretEnc), input, m.lastUsedStep);
        if (step !== null) {
          await tx.update(adminMfa).set({ lastUsedStep: step, failedAttempts: 0, lockedUntil: null }).where(eq(adminMfa.userId, userId));
          return { ok: true as const, usedRecoveryCode: false };
        }
      }
      const failures = m.failedAttempts + 1;
      await tx
        .update(adminMfa)
        .set({
          failedAttempts: failures >= MAX_FAILURES ? 0 : failures,
          lockedUntil: failures >= MAX_FAILURES ? sql`now() + make_interval(mins => ${LOCK_MINUTES})` : m.lockedUntil,
        })
        .where(eq(adminMfa.userId, userId));
      if (failures >= MAX_FAILURES) {
        await this.audit.log({ actorUserId: userId, action: 'mfa.locked', entityType: 'user', entityId: userId, ip }, tx);
      }
      return { ok: false as const };
    });
    if (!result.ok) throw new ApiError(HttpStatus.BAD_REQUEST, 'MFA_CODE_INVALID', 'کد واردشده درست نیست');
    await this.markSession(sessionId);
    return { verified: true, usedRecoveryCode: result.usedRecoveryCode };
  }

  /** New recovery codes (old ones stop working). Needs a current TOTP code. */
  async regenerateRecoveryCodes(userId: string, code: string, ip: string | null) {
    await this.requireAdmin(userId);
    const recoveryCodes = newRecoveryCodes();
    await this.db.transaction(async (tx) => {
      const [m] = await tx.select().from(adminMfa).where(and(eq(adminMfa.userId, userId), isNotNull(adminMfa.confirmedAt))).for('update').limit(1);
      if (!m) throw new ApiError(HttpStatus.BAD_REQUEST, 'MFA_NOT_ENROLLED', 'ورود دومرحله‌ای فعال نشده است');
      const step = verifyTotp(this.box.open(m.secretEnc), code, m.lastUsedStep);
      if (step === null) throw new ApiError(HttpStatus.BAD_REQUEST, 'MFA_CODE_INVALID', 'کد واردشده درست نیست');
      await tx
        .update(adminMfa)
        .set({ lastUsedStep: step, recoveryCodeHashes: recoveryCodes.map((c) => this.hashRecovery(c)) })
        .where(eq(adminMfa.userId, userId));
      await this.audit.log({ actorUserId: userId, action: 'mfa.recovery_codes_regenerated', entityType: 'user', entityId: userId, ip }, tx);
    });
    return { recoveryCodes };
  }

  /** super_admin resets a lost authenticator: the admin must enroll again. */
  async reset(actorId: string, userId: string, ip: string | null) {
    await this.db.transaction(async (tx) => {
      await tx.delete(adminMfa).where(eq(adminMfa.userId, userId));
      await tx.update(sessions).set({ mfaVerifiedAt: null }).where(eq(sessions.userId, userId));
      await this.audit.log({ actorUserId: actorId, action: 'mfa.reset', entityType: 'user', entityId: userId, ip }, tx);
    });
    return { reset: true };
  }
}
