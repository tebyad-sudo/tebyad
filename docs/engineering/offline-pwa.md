# کتابخانه آفلاین (PWA) و اعلان پوش

نسخه سند: `v1.0` · کد: `0.3.0` · ۲۰۲۶-۱۲-۱۸ · دستورکار: `TASK-003`، `TASK-015` · ADR-0009

## ۱. اجزا

| جزء | محل | کار |
|---|---|---|
| Service Worker | `apps/web/public/sw.js` | دست‌نویس (بدون Serwist، ADR-0009)؛ صفحه `/offline` و فایل‌هایش را پیش‌کش می‌کند، `/_next/static` را cache-first، ناوبری بدون اینترنت ← `/offline`؛ **هرگز `/api` را کش نمی‌کند**؛ رویداد `push` و `notificationclick` |
| ثبت SW | `components/sw-register.tsx` | فقط در production (یا `NEXT_PUBLIC_SW_DEV=1`) |
| پایگاه محلی | `lib/offline-db.ts` (Dexie / IndexedDB) | جدول‌های `articles`، `calculators`، `meta` |
| صفحه آفلاین | `app/offline/` | جستجو، فهرست، نمایش مقاله و ماشین‌حساب بدون اینترنت |
| API | `GET /api/clinical/offline/sync` | تغییرات مقاله‌ها پس از `since` با صفحه‌بندی keyset |

## ۲. همگام‌سازی

1. پس از ورود (و هر بار باز شدن برنامه با اینترنت) `syncOffline()` اجرا می‌شود.
2. درخواست اول با `since` = آخرین `nextSince` ذخیره‌شده (یا خالی برای بار اول)، سپس با `cursor` تا تمام شدن صفحه‌ها.
3. پاسخ: `{ serverTime, nextSince, accessEndsAt, offlineMaxDays, articles, removed, nextCursor }` (دسته‌ها از `GET /api/clinical/categories` جدا گرفته می‌شوند). `nextSince` = زمان سرور منهای ۲
   دقیقه تا تراکنش‌هایی که هم‌زمان commit شده‌اند از دست نروند (تکرار بی‌ضرر است چون upsert است).
4. مقاله‌های از انتشار خارج‌شده در `removed` می‌آیند و محلی پاک می‌شوند.
5. ماشین‌حساب‌های منتشرشده هم در همان دور ذخیره می‌شوند.

## ۳. قفل (`offlineStatus`)

| وضعیت | شرط | رفتار |
|---|---|---|
| `never_synced` | هنوز همگام نشده | پیام «یک بار با اینترنت وارد شوید» |
| `subscription_ended` | `now > accessEndsAt` | محتوا نمایش داده نمی‌شود |
| `sync_too_old` | آخرین همگام‌سازی قدیمی‌تر از `OFFLINE_MAX_DAYS` (۱۴) | تا همگام‌سازی بعدی قفل |

خروج از حساب یا پاسخ `402` از سرور ← `clearOffline()` همه داده محلی را پاک می‌کند. این قفل سمت مرورگر است و کاربر فنی
می‌تواند IndexedDB را بخواند؛ هدف جلوگیری از استفاده عادی پس از پایان اشتراک است، نه DRM.

## ۴. اعلان پوش (Web Push / VAPID)

- `GET /api/notifications/push-config` ← کلید عمومی VAPID (یا `enabled: false`).
- `components/push-toggle.tsx` اجازه می‌گیرد، `PushManager.subscribe` و ثبت در `POST /api/me/push-subscriptions`.
- ارسال: `VapidPushSender` (کتابخانه `web-push`) پشت `PushSender`؛ پاسخ ۴۰۴/۴۱۰ ← حذف اشتراک. بدون کلید VAPID، اعلان فقط
  پیامکی و درون‌برنامه‌ای است.
- آیفون: پوش فقط وقتی سایت به صفحه اصلی اضافه شده باشد (iOS 16.4+).

## ۵. آزمون

`test/offline.e2e-spec.ts` (صفحه‌بندی، حذف‌ها، ۴۰۲ بدون اشتراک)، `notifications/vapid-push.spec.ts`، و بررسی دستی در Chromium:
قطع شبکه ← جستجو و باز کردن مقاله در `/offline` (تصاویر در گزارش v0.3). مانده: آزمون روی اندروید و آیفون واقعی.
