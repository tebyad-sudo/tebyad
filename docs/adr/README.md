# تصمیم‌های فنی (ADR)

نسخه سند: `v1.1` · ۲۰۲۶-۱۲-۱۸

هر ADR پس از پذیرش ویرایش نمی‌شود؛ تغییر = ADR جدید با «جایگزین ADR-xxxx». تصمیم‌های کسب‌وکار در `DEC-###` هستند.

| شماره | عنوان | وضعیت |
|---|---|---|
| [ADR-0001](0001-own-database-module.md) | ماژول دیتابیس اختصاصی به‌جای @nestjs/drizzle | پذیرفته‌شده |
| [ADR-0002](0002-worker-process-pg-boss.md) | جداسازی worker و صف pg-boss داخل Postgres | پذیرفته‌شده |
| [ADR-0003](0003-double-entry-ledger.md) | دفتر مالی دوطرفه با تضمین در دیتابیس | پذیرفته‌شده |
| [ADR-0004](0004-offline-review-replay.md) | همگام‌سازی آفلاین فلش‌کارت با بازپخش لاگ | پذیرفته‌شده |
| [ADR-0005](0005-encrypted-hls-signed-path.md) | HLS رمزدار با توکن امضاشده در مسیر | پذیرفته‌شده |
| [ADR-0006](0006-external-services-behind-interfaces.md) | هر سرویس بیرونی پشت کلاس انتزاعی | پذیرفته‌شده |
| [ADR-0007](0007-idempotent-checkout.md) | خرید idempotent و callback زیر قفل | پذیرفته‌شده |
| [ADR-0008](0008-sanitize-on-write.md) | پاک‌سازی HTML هنگام ذخیره | پذیرفته‌شده |
| [ADR-0009](0009-hand-written-service-worker.md) | Service Worker دست‌نویس و Dexie به‌جای Serwist | پذیرفته‌شده |
| [ADR-0010](0010-in-house-totp.md) | TOTP داخلی برای ورود دومرحله‌ای ادمین | پذیرفته‌شده |
| [ADR-0011](0011-postgres-rate-limit-store.md) | ذخیره‌ساز محدودیت نرخ در Postgres | پذیرفته‌شده |
| [ADR-0012](0012-nginx-secure-link-hls.md) | سرو HLS با Nginx secure_link | پذیرفته‌شده (پیامد ADR-0005 را جایگزین می‌کند) |
| [ADR-0013](0013-declarative-calculators-and-sdk-free-telemetry.md) | ماشین‌حساب اعلانی و گزارش خطا بدون SDK | پذیرفته‌شده |
| [ADR-0014](0014-legacy-import.md) | انتقال سامانه قبلی: ذخیره خام، نگاشت شناسه، اعمال در اولین ورود | پذیرفته‌شده |
| [ADR-0015](0015-unified-catalog-entitlements.md) | کاتالوگ یکپارچه محصولات و جدول واحد دسترسی | پذیرفته‌شده (ADR-0014 بند ۴ را جایگزین می‌کند) |
