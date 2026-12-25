# ADR-0002: جداسازی worker و صف pg-boss داخل Postgres

وضعیت: پذیرفته‌شده (پیشنهاد Claude، در انتظار تأیید مالک) · تاریخ: ۲۰۲۶-۱۲-۱۷ · نسخه کد: `0.2.0`

## زمینه

تبدیل ویدیو، PDF، پیامک و embedding سنگین یا کندند و نباید پاسخ‌دهی API را کند کنند. معماری توافق‌شده Redis ندارد.

## تصمیم

همان کد NestJS با دو ورودی: `main.ts` (HTTP، `JOBS_MODE=send`) و `worker.ts` (بدون HTTP، `JOBS_MODE=worker`). صف pg-boss در همان Postgres؛ کارهای زمان‌بندی‌شده با cron pg-boss که فقط یک worker اجرا می‌کند.

## پیامد

یک سرویس کمتر؛ مقیاس با `--scale worker=N`. بار صف روی Postgres کم است؛ اگر روزی زیاد شد، فقط `JobsService` عوض می‌شود.
