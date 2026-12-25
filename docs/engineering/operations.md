# راه‌اندازی و عملیات

نسخه سند: `v1.1` · کد: `0.3.0` · ۲۰۲۶-۱۲-۱۸

> هیچ‌کدام از این مراحل روی production انجام نشده است. استقرار فقط با اجازه مالک.

## ۱. اجرای کامل با Docker (یک سرور)

```bash
cp .env.example .env
# AUTH_PEPPER را با `openssl rand -base64 48`، HLS_LINK_SECRET را با `openssl rand -hex 32` و POSTGRES_PASSWORD را پر کنید
docker compose up -d --build
# http://localhost:8080
```

سرویس‌ها: `db` ← `migrate` (یک‌بار) ← `api`، `worker`، `web`، `gotenberg`، `nginx`. حجم‌ها: `db-data` (دیتابیس) و
`storage` (ویدیو، رسانه، PDF) — **هر دو باید پشتیبان‌گیری شوند** (بخش ۶).

پروفایل‌های اختیاری:

| پروفایل | فرمان | چه می‌کند |
|---|---|---|
| `backup` | `docker compose --profile backup up -d` | سرویس `backup` (پشتیبان روزانه WAL-G) و کار `restore-check` |
| `embedding` | `docker compose --profile embedding up -d` و `EMBEDDING_URL=http://embedding:7997` | جستجوی معنایی و دستیار (bge-m3 روی CPU، اولین اجرا مدل ~۲ گیگ را دانلود می‌کند) |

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

نیازمندی worker: `ffmpeg` و `ffprobe` روی سیستم (در تصویر Docker نصب است). در توسعه، ورود دومرحله‌ای ادمین فعال است؛
برای خاموش کردن موقت محلی `ADMIN_MFA_ROLES=` (خالی). Service Worker فقط در build تولیدی فعال است (`NEXT_PUBLIC_SW_DEV=1` برای آزمون محلی).

## ۳. آزمون‌ها

```bash
pnpm lint && pnpm typecheck && pnpm test           # واحد
pnpm --filter api test:e2e                         # end-to-end روی Postgres واقعی (پایگاه tebyad_test)
```

آزمون‌های e2e پایگاه آزمون را از صفر می‌سازند، ویدیو را با ffmpeg واقعاً تبدیل و رمزگشایی می‌کنند، سرور جعلی embedding،
مدل زبانی و GlitchTip راه می‌اندازند، و هیچ داده واقعی ندارند.

## ۴. متغیرهای محیطی

فهرست کامل و توضیح هر کدام در [`.env.example`](../../.env.example)؛ اعتبارسنجی در `apps/api/src/config/env.ts`
(برنامه با مقدار نامعتبر بالا نمی‌آید). مهم‌ترین‌ها برای production:

| متغیر | مقدار production |
|---|---|
| `NODE_ENV` | `production` |
| `AUTH_PEPPER` | تصادفی ۴۸ بایت؛ **تغییرش همه نشست‌ها، کدها و رازهای TOTP ادمین‌ها را باطل می‌کند** |
| `HLS_LINK_SECRET` | تصادفی ۳۲ بایت hex؛ مشترک API و Nginx؛ در production اجباری |
| `COOKIE_SECURE` | `true` |
| `WEB_ORIGIN` | نشانی اصلی سایت با https |
| `SMS_PROVIDERS` | دو ارائه‌دهنده واقعی (پس از `TASK-009`) |
| `PAYMENT_GATEWAY` | آداپتر واقعی (پس از انتخاب درگاه) |
| `GOTENBERG_URL` | `http://gotenberg:3000` |
| `ERROR_TRACKER_DSN` | DSN پروژه در GlitchTip (بخش ۷) |
| `APP_RELEASE` | شناسه نسخه، مثلاً `v0.3.0` یا sha کامیت |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | یک‌بار با `npx web-push generate-vapid-keys`؛ تغییرش اشتراک‌های پوش را باطل می‌کند |
| `EMBEDDING_URL` | `http://embedding:7997` |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | پس از انتخاب ارائه‌دهنده (`Q-032`) |
| `WALG_*` | بخش ۶ |

## ۵. کارهای روزمره

| کار | روش |
|---|---|
| اولین مدیر کل | `INSERT INTO user_roles (user_id, role) VALUES ('<id>', 'super_admin');` (یک‌بار، روی سرور) |
| دادن نقش ادمین | پنل مدیریت ← کاربران ← جستجو ← نقش‌ها (فقط `super_admin`) |
| ادمینی که گوشی TOTP را گم کرده | با کد بازیابی وارد شود؛ یا `super_admin` در پنل «بازنشانی ورود دومرحله‌ای» را بزند |
| بستن همه نشست‌های یک کاربر | پنل ← کاربران ← «خروج از همه دستگاه‌ها» |
| اجرای تطبیق مالی | پنل مدیریت ← مالی ← «اجرای تطبیق»، یا خودکار هر شب |
| تبدیل دوباره ویدیوی خراب | `POST /api/admin/courses/videos/:id/transcode` |
| بررسی کارهای صف | `GET /api/health/ready` (تعداد منتظر) و جدول `pgboss.job` (وضعیت `failed`) |
| فعال کردن هدیه پروفایل | `PROFILE_GIFT_RIAL` پس از تصمیم مالک (`Q-014`) |
| بازبینی پاسخ‌های دستیار | پنل ← محتوا ← «بازبینی دستیار» (پاسخ‌های بی‌منبع و بازخورد منفی) |

## ۶. پشتیبان‌گیری و بازیابی (WAL-G)

تصویر `infra/postgres/Dockerfile` = pgvector/Postgres 16 + WAL-G 3.0.7 (با بررسی sha256). سه بخش:

1. **آرشیو پیوسته WAL:** سرویس `db` با `archive_mode=on` هر فایل WAL را با `archive-wal.sh` به S3 می‌فرستد؛ `archive_timeout=300`
   یعنی حداکثر ۵ دقیقه داده در سرور کم‌کار از دست می‌رود (RPO ≈ ۵ دقیقه). بدون `WALG_S3_PREFIX` اسکریپت کاری نمی‌کند (توسعه).
2. **پشتیبان پایه روزانه:** سرویس `backup` (پروفایل `backup`) اگر هیچ پشتیبانی نباشد فوراً یکی می‌گیرد، بعد هر روز ساعت
   `BACKUP_HOUR` (UTC) و فقط پس از موفقیت آن `wal-g delete retain FULL $WALG_RETAIN_FULL` (پیش‌فرض ۷ نسخه کامل). برای هشدار، در
   Uptime Kuma یک مانیتور از نوع Push (بازه ۲۵ ساعت) بسازید و نشانی‌اش را در `BACKUP_HEARTBEAT_URL` بگذارید: فقط پس از پشتیبان موفق صدا زده می‌شود.
3. **آزمون بازیابی ماهانه:** `docker compose --profile backup run --rm restore-check` آخرین پشتیبان را در حجم موقت بازیابی،
   WAL را تا آخر اجرا و بررسی‌های سلامت را اجرا می‌کند (تعداد کاربران، **توازن دفتر مالی**)؛ خروجی `RESTORE OK`. نتیجه را در
   گزارش ماهانه ثبت کنید.

پیکربندی در `.env`: `WALG_S3_PREFIX` (مثلاً `s3://tebyad-backup/db`)، `WALG_S3_ENDPOINT`، کلیدها، و **`WALG_LIBSODIUM_KEY`**
(`openssl rand -hex 32`). پشتیبان‌ها سمت سرور رمز می‌شوند؛ **نسخه‌ای از این کلید را بیرون از سرور نگه دارید**، بدون آن بازیابی
ممکن نیست. فضای S3 باید در دیتاسنتر دیگری باشد (ردیف ۲۱ معماری).

بازیابی واقعی (فاجعه): سرور جدید ← همان `.env` ← حجم `db-data` خالی ← اجرای همان دستورات `restore-check.sh` روی حجم اصلی
(یا `wal-g backup-fetch` + `recovery.signal`، برای نقطه زمانی خاص `recovery_target_time`) ← `docker compose up -d`.

فایل‌ها (`storage`): ویدیوهای HLS از فایل اصلی قابل بازسازی‌اند ولی فایل اصلی و رسانه‌ها نه؛ همگام‌سازی روزانه حجم با
`rclone sync` به همان S3 (فرمان در سرور، کلید فقط روی سرور). آزمون این بخش در محیط ابری انجام شد: پشتیبان، افزودن ردیف
پس از پشتیبان، بازیابی و دیدن همان ردیف از WAL، توازن دفتر، و رمز بودن فایل‌ها (هیچ متن خوانا در آرشیو).

## ۷. پایش (Monitoring)

روی **سرور کوچک جدا** (`infra/monitoring/`): Uptime Kuma (در دسترس بودن) و GlitchTip (خطاها، سازگار با Sentry).

```bash
cd infra/monitoring && cp .env.example .env    # رمزها را پر کنید
docker compose up -d
docker compose run --rm glitchtip-migrate ./manage.py createsuperuser
```

۱. در GlitchTip سازمان و پروژه بسازید و DSN را در `ERROR_TRACKER_DSN` سرور اصلی بگذارید. API خطاهای 5xx، خطای کارهای
   پس‌زمینه و خطاهای مرورگر (از `POST /api/telemetry/client-error`) را می‌فرستد. بدون DSN خطاها فقط در لاگ API‌اند.
۲. در Uptime Kuma مانیتورهای [`infra/monitoring/README.md`](../../infra/monitoring/README.md) را بسازید
   (`/api/health`، `/api/health/ready`، صفحه اصلی، انقضای گواهی TLS) و اعلان (پیامک/تلگرام/ایمیل) تنظیم کنید.

`GET /api/health` ارزان است (زنده بودن + دسترسی دیتابیس). `GET /api/health/ready` تأخیر دیتابیس، وضعیت استخر اتصال و تعداد
کارهای منتظر را می‌دهد و اگر دیتابیس قطع یا صف بیش از `HEALTH_MAX_QUEUE_BACKLOG` باشد `503` برمی‌گرداند.

## ۸. آزمون بار (k6)

```bash
pnpm --filter api loadtest:seed -- 300     # ۳۰۰ کاربر ساختگی 09998… با اشتراک و نشست ← loadtest/.tokens.json
k6 run -e BASE_URL=https://staging.example -e PROFILE=target [-e VIDEO_ID=<uuid>] loadtest/k6/tebyad.js
pnpm --filter api loadtest:seed -- --clean # پاک کردن کاربران آزمون
```

- **فقط روی کپی آزمایشی**، هرگز production. اسکریپت seed با `NODE_ENV=production` اجرا نمی‌شود.
- چون همه درخواست‌ها از یک IP است، روی سرور آزمون `RATE_LIMIT_PER_MINUTE` را بالا ببرید (وگرنه همه `429` می‌شوند؛ شمارنده
  `rate_limited` در خروجی).
- پروفایل‌ها: `smoke`، `quick` (۱۱۵ کاربر)، `target` (۳۳۰)، **`peak` (۱۰۰۰ کاربر هم‌زمان، هدف مالک `DEC-071`)**، `stress` (۱۶۳۰).
  سناریوها: مرور عمومی، جستجو و خواندن مقاله، آزمون ۲۰ سؤالی کامل، پخش ویدیو (با `VIDEO_ID`)، کتابخانه (فهرست، صفحه محصول، «مال من»).
  `-e RAMP_UP=1m -e DURATION=2m` همان ترکیب را کوتاه‌تر اجرا می‌کند.
- آستانه‌ها: p95 خواندن < ۵۰۰ms، کتابخانه < ۴۰۰ms، نوشتن < ۸۰۰ms، پایان آزمون < ۱۵۰۰ms، قطعه ویدیو < ۳۰۰ms، خطا < ۱٪.

### ظرفیت و اتصال‌های دیتابیس

| مورد | مقدار پیشنهادی |
|---|---|
| استخر اتصال هر نمونه API (`DB_POOL_MAX`) | ۲۰ |
| تعداد نمونه API × `DB_POOL_MAX` + worker | کمتر از `max_connections` Postgres منهای ۱۰ (پیش‌فرض ۱۰۰) |
| بیش از ۴ نمونه API | PgBouncer در حالت transaction جلوی Postgres |
| فهرست عمومی کتابخانه | کش ۳۰ ثانیه در API + `Cache-Control: public, max-age=30` (Nginx می‌تواند کش کند) |
| فایل‌های ویدیو و صدا | مستقیم از Nginx (`secure_link`) یا با Range از API؛ هرگز کل فایل در حافظه |

نتیجه اجرای محلی پروفایل `peak` (بدون ویدیو، ۸۵۰ کاربر، یک نمونه API، همه روی یک ماشین ۴ هسته‌ای): p95 کل ۲۲ms، کتابخانه ۸ms،
خطا ۰٪. روی سرور واقعی با ویدیو دوباره اجرا شود.

## ۹. انتشار نسخه

۱. PR با CI سبز ← بازبینی ← ادغام توسط مالک. ۲. `CHANGELOG.md` و نسخه‌ها. ۳. روی سرور: `git pull` ←
`APP_RELEASE=<نسخه>` در `.env` ← `docker compose up -d --build` (مهاجرت خودکار پیش از API اجرا می‌شود). ۴. بررسی
`GET /api/health/ready`، GlitchTip و لاگ‌ها.

## ۱۰. سرورها و فضای ذخیره‌سازی (مشخصات خرید، `DEC-086`)

هدف: حدود ۱۰۰ هزار کاربر و ۱۰۰۰ کاربر هم‌زمان (`DEC-071`). همه در دیتاسنتر داخل ایران، تا پرداخت، پیامک و
سرعت برای کاربر داخلی مشکلی نداشته باشد. سیستم‌عامل همه: Ubuntu Server 24.04 LTS.

| # | چه چیزی | مشخصات پیشنهادی | کار آن |
|---|---|---|---|
| ۱ | سرور تست (staging) | ۴ هسته، ۸ گیگ رم، ۱۶۰ گیگ NVMe، یک IP | آزمایش هر نسخه پیش از سرور اصلی؛ داده ساختگی |
| ۲ | سرور اصلی | ۱۶ هسته اختصاصی (نه اشتراکی)، ۳۲ گیگ رم، ۲ دیسک NVMe یک‌ترابایتی (RAID1)، پورت ۱ گیگابیت، ترافیک نامحدود یا دست‌کم ۲۰ ترابایت در ماه | API، وب، Postgres، صف کارها، جستجوی معنایی (bge-m3 روی CPU حدود ۳ گیگ رم)، تبدیل ویدیو با ffmpeg، Gotenberg |
| ۳ | فضای ابری اصلی (S3-compatible) | شروع ۲ ترابایت، قابل افزایش؛ با CDN جلوی آن | ویدیوها (HLS)، کتاب، صوت، تصویرها |
| ۴ | فضای ابری پشتیبان (S3-compatible) | شروع ۲ ترابایت، **در شرکت یا دیتاسنتری غیر از ۲ و ۳**، با نسخه‌بندی (versioning) | پشتیبان رمزشده پایگاه داده با WAL-G (`§۶`) و رونوشت فایل‌های رسانه |

نکته‌ها:

- **پهنای باند ویدیو** بیشترین هزینه است: هر ساعت ویدیو ۷۲۰p حدود ۱ گیگابایت ترافیک است؛ ۱۰۰۰ نفر هم‌زمان در ۷۲۰p
  حدود ۲ گیگابیت بر ثانیه می‌خواهند، که از یک سرور برنمی‌آید. برای همین ویدیو از فضای ابری و CDN پخش می‌شود و سرور
  اصلی فقط اجازه دسترسی را می‌دهد.
- فضای ویدیو: هر ساعت ویدیو با کیفیت‌های ۷۲۰ و ۴۸۰ حدود ۱٫۵ گیگابایت جا می‌گیرد؛ ۲ ترابایت برای حدود ۱۳۰۰ ساعت کافی است.
- **وضعیت فعلی کد**: فایل‌ها فعلاً روی دیسک سرور ذخیره می‌شوند (`STORAGE_DIR`، پشت رابط `StorageProvider`). اتصال
  فضای ابری S3 (مورد ۳) یک کار کوچک بعدی است که با همین رابط اضافه می‌شود؛ تا آن زمان دیسک ۱ ترابایتی سرور اصلی کافی است.
  پشتیبان‌گیری WAL-G (مورد ۴) همین الان با S3 کار می‌کند.
- با رشد بیشتر، اولین جداسازی: پایگاه داده روی سرور خودش (۸ هسته، ۳۲ گیگ، NVMe).
- از هر سرویس فقط **کلید دسترسی** لازم است که مستقیم در فایل `.env` روی سرور گذاشته می‌شود، نه در گفتگو یا گیت.
