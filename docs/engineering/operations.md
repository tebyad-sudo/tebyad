# راه‌اندازی و عملیات

نسخه سند: `v1.0` · کد: `0.2.0` · ۲۰۲۶-۱۲-۱۷

> هیچ‌کدام از این مراحل روی production انجام نشده است. استقرار فقط با اجازه مالک.

## ۱. اجرای کامل با Docker (یک سرور)

```bash
cp .env.example .env
# AUTH_PEPPER را با `openssl rand -base64 48` و POSTGRES_PASSWORD را پر کنید
docker compose up -d --build
# http://localhost:8080
```

سرویس‌ها: `db` ← `migrate` (یک‌بار) ← `api`، `worker`، `web`، `gotenberg`، `nginx`. حجم‌ها: `db-data` (دیتابیس) و
`storage` (ویدیو، رسانه، PDF) — **هر دو باید پشتیبان‌گیری شوند**.

مقیاس worker برای تبدیل ویدیوی بیشتر: `docker compose up -d --scale worker=3`.

## ۲. توسعه محلی بدون Docker

```bash
pnpm install && pnpm build:shared
# Postgres 16 با pgvector؛ DATABASE_URL در .env
pnpm db:migrate && pnpm db:seed          # داده ساختگی، ادمین ساختگی 09120000000
pnpm dev:api                             # :4000 (کد OTP در لاگ API چاپ می‌شود)
JOBS_MODE=worker node apps/api/dist/worker.js   # پس از build، برای ویدیو و کارهای زمان‌بندی‌شده
pnpm dev:web                             # :3000
```

نیازمندی worker: `ffmpeg` و `ffprobe` روی سیستم (در تصویر Docker نصب است).

## ۳. آزمون‌ها

```bash
pnpm lint && pnpm typecheck && pnpm test           # واحد
pnpm --filter api test:e2e                         # end-to-end روی Postgres واقعی (پایگاه tebyad_test)
```

آزمون‌های e2e پایگاه آزمون را از صفر می‌سازند، ویدیو را با ffmpeg واقعاً تبدیل و رمزگشایی می‌کنند، و هیچ داده واقعی ندارند.

## ۴. متغیرهای محیطی

فهرست کامل و توضیح هر کدام در [`.env.example`](../../.env.example)؛ اعتبارسنجی در `apps/api/src/config/env.ts`
(برنامه با مقدار نامعتبر بالا نمی‌آید). مهم‌ترین‌ها برای production:

| متغیر | مقدار production |
|---|---|
| `NODE_ENV` | `production` |
| `AUTH_PEPPER` | تصادفی ۴۸ بایت؛ **تغییرش همه نشست‌ها و کدها را باطل می‌کند** |
| `COOKIE_SECURE` | `true` |
| `WEB_ORIGIN` | نشانی اصلی سایت با https |
| `SMS_PROVIDERS` | دو ارائه‌دهنده واقعی (پس از `TASK-009`) |
| `PAYMENT_GATEWAY` | آداپتر واقعی (پس از انتخاب درگاه) |
| `GOTENBERG_URL` | `http://gotenberg:3000` |

## ۵. کارهای روزمره

| کار | روش |
|---|---|
| دادن نقش ادمین | `INSERT INTO user_roles (user_id, role) VALUES ('<id>', 'content_admin');` |
| اجرای تطبیق مالی | پنل مدیریت ← مالی ← «اجرای تطبیق»، یا خودکار هر شب |
| تبدیل دوباره ویدیوی خراب | `POST /api/admin/courses/videos/:id/transcode` |
| بررسی کارهای صف | جدول‌های `pgboss.job` (وضعیت `failed`) |
| فعال کردن هدیه پروفایل | `PROFILE_GIFT_RIAL` پس از تصمیم مالک (`Q-014`) |

## ۶. پشتیبان‌گیری و بازیابی (برنامه، `TASK-014`)

WAL-G برای Postgres (پشتیبان پیوسته به S3 دوم) + همگام‌سازی حجم `storage`. آزمون بازیابی ماهانه. RPO/RTO در `Q-033`.

## ۷. انتشار نسخه

۱. PR با CI سبز ← بازبینی ← ادغام توسط مالک. ۲. `CHANGELOG.md` و نسخه‌ها. ۳. روی سرور: `git pull` ←
`docker compose up -d --build` (مهاجرت خودکار پیش از API اجرا می‌شود). ۴. بررسی `GET /api/health` و لاگ‌ها.
