# امنیت ادمین: ورود دومرحله‌ای، کاربران و نقش‌ها، لاگ ممیزی

نسخه سند: `v1.0` · کد: `0.3.0` · ۲۰۲۶-۱۲-۱۸ · دستورکار: `TASK-001`، `TASK-019` · کد: `apps/api/src/modules/admin`، `auth/roles.ts`

## ۱. ورود دومرحله‌ای (TOTP)

- استاندارد RFC 6238 (۶ رقم، دوره ۳۰ ثانیه، تحمل ±۱ دوره)؛ پیاده‌سازی بدون کتابخانه در `admin/totp.ts` با آزمون بردارهای
  رسمی RFC (`totp.spec.ts`). با Google Authenticator، Microsoft Authenticator، Aegis و ۱Password کار می‌کند.
- راز TOTP با **AES-256-GCM** رمز و ذخیره می‌شود؛ کلید با HKDF از `AUTH_PEPPER` ساخته می‌شود (جدول `admin_mfa`). نسخه خوانا
  هرگز در دیتابیس یا لاگ نیست.
- ۱۰ کد بازیابی یک‌بارمصرف (قالب `abcd-2345`)، فقط HMAC ذخیره می‌شود، و فقط یک بار هنگام ساخت نمایش داده می‌شوند.
- ۵ تلاش ناموفق ← قفل ۱۵ دقیقه (`429 MFA_LOCKED`).

### جریان

| مرحله | مسیر | نتیجه |
|---|---|---|
| وضعیت | `GET /api/admin/mfa` | `{ enrolled, verified, required, lockedUntil }` |
| ثبت | `POST /api/admin/mfa/enroll` | راز، `otpauth://` و QR (SVG) — هنوز فعال نیست |
| تأیید ثبت | `POST /api/admin/mfa/confirm` `{ code }` | فعال‌سازی + کدهای بازیابی؛ نشست فعلی تأییدشده |
| ورود | `POST /api/admin/mfa/verify` `{ code }` (کد ۶رقمی یا کد بازیابی) | `sessions.mfa_verified_at = now()` |
| کدهای تازه | `POST /api/admin/mfa/recovery-codes` `{ code }` | کدهای قبلی باطل |
| بازنشانی برای ادمین دیگر | `DELETE /api/admin/users/:id/mfa` (`super_admin`) | ثبت در لاگ ممیزی |

### اجرا (`auth/roles.ts`)

`RolesGuard` پس از بررسی نقش، اگر کاربر نقشی از `ADMIN_MFA_ROLES` داشته باشد (پیش‌فرض: همه نقش‌های ادمین):
ثبت‌نشده ← `403 MFA_ENROLLMENT_REQUIRED`؛ نشست تأییدنشده یا قدیمی‌تر از `ADMIN_MFA_TTL_HOURS` (۱۲) ← `403 MFA_REQUIRED`.
مسیرهای `/admin/mfa/*` خودشان از این شرط معاف‌اند. در وب، `app/admin/mfa-gate.tsx` بر اساس همین کدها صفحه ثبت/ورود را نشان
می‌دهد. آزمون‌های e2e این شرط را با `ADMIN_MFA_ROLES=''` خاموش می‌کنند و `admin.e2e-spec.ts` آن را جداگانه روشن آزمون می‌کند.

## ۲. مدیریت کاربران و نقش‌ها

| مسیر | نقش | توضیح |
|---|---|---|
| `GET /api/admin/users?q=` | `support_agent`، `finance_admin` | جستجو با موبایل/نام (حداکثر ۵۰) |
| `GET /api/admin/users/:id` | همان | پروفایل، نقش‌ها، دسترسی، نشست‌های فعال، وضعیت TOTP |
| `PUT /api/admin/users/:id/roles` | `super_admin` | جایگزینی کامل فهرست نقش‌ها؛ مانع حذف نقش خود و حذف آخرین مدیر کل (قفل مشورتی) |
| `POST /api/admin/users/:id/status` | `super_admin` | فعال/غیرفعال؛ غیرفعال کردن همه نشست‌ها را می‌بندد |
| `POST /api/admin/users/:id/sessions/revoke` | `support_agent` | خروج کاربر از همه دستگاه‌ها |
| `GET /api/admin/audit-logs` | `super_admin` | فیلتر با کاربر، نوع کار، بازه؛ صفحه‌بندی keyset |

همه تغییرات در `audit_logs` (کننده، IP، پیش و پس). وب: `app/admin/users-admin.tsx` و `security-admin.tsx`.

## ۳. محدودیت نرخ مشترک

`@nestjs/throttler` با ذخیره‌ساز `PgThrottlerStorage` (`modules/ratelimit`): جدول `UNLOGGED` `rate_limits`، یک دستور UPSERT
پنجره ثابت در هر درخواست، بدون رقابت بین نمونه‌ها. `RATE_LIMIT_STORE=memory` فقط برای یک نمونه. ردیف‌های قدیمی در کار `cleanup`
حذف می‌شوند. چرا Postgres و نه Redis: ADR-0011.

## ۴. آزمون

`totp.spec.ts` (بردارهای RFC، رمز و بازگشایی، کد بازیابی)، `test/admin.e2e-spec.ts` (ثبت، ورود، قفل، کد بازیابی، نقش‌ها،
مانع آخرین مدیر کل، غیرفعال‌سازی و بستن نشست‌ها، لاگ ممیزی).
