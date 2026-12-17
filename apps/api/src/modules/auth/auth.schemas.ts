import { normalizeIranMobile, toEnglishDigits } from '@tebyad/shared';
import { z } from 'zod';

const mobile = z
  .string()
  .transform((v, ctx) => {
    const m = normalizeIranMobile(v);
    if (!m) {
      ctx.addIssue({ code: 'custom', message: 'شماره موبایل معتبر نیست' });
      return z.NEVER;
    }
    return m;
  });

export const requestOtpSchema = z.object({ mobile });
export type RequestOtpDto = z.infer<typeof requestOtpSchema>;

export const verifyOtpSchema = z.object({
  mobile,
  code: z
    .string()
    .transform((v) => toEnglishDigits(v).trim())
    .pipe(z.string().regex(/^\d{4,6}$/, 'کد تأیید معتبر نیست')),
});
export type VerifyOtpDto = z.infer<typeof verifyOtpSchema>;

export const replaceSessionSchema = z.object({
  ticket: z.string().min(20),
  revokeSessionId: z.uuid(),
});
export type ReplaceSessionDto = z.infer<typeof replaceSessionSchema>;
