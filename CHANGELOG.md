# تغییرات (Changelog)

قالب: [Keep a Changelog](https://keepachangelog.com/) · نسخه‌گذاری: [SemVer](https://semver.org/) — سیاست نسخه‌گذاری در
[`docs/engineering/versioning.md`](docs/engineering/versioning.md).

تا انتشار عمومی (`1.0.0`) نسخه‌ها `0.x` هستند: هر نسخه minor ممکن است API یا اسکیمای ناسازگار داشته باشد و در همین فایل
ذکر می‌شود. هیچ‌کدام از این نسخه‌ها هنوز روی production نرفته‌اند.

## [Unreleased]

- (خالی)

## [0.3.0] — ۲۰۲۶-۱۲-۱۸ (PR #3، شاخه `claude/project-thread-0488jv`)

همه بخش‌های نرم‌افزار که به داده یا انتخاب مالک وابسته نیستند. ۶۲ آزمون end-to-end روی Postgres واقعی + ۲۴ آزمون واحد API +
۳۷ آزمون واحد `shared`. راهنمای ادامه کار: [`docs/engineering/HANDOFF.md`](docs/engineering/HANDOFF.md).

### افزوده
- **امنیت ادمین (`TASK-001`، `TASK-019`):** ورود دومرحله‌ای TOTP برای نقش‌های ادمین (راز رمزشده، کد بازیابی، قفل پس از ۵ خطا،
  تأیید دوباره هر ۱۲ ساعت)، مدیریت کاربران (جستجو، جزئیات، تخصیص نقش با مانع حذف آخرین مدیر کل، غیرفعال‌سازی، بستن نشست‌ها)،
  نمایش لاگ ممیزی. پنل‌های «کاربران» و «امنیت».
- **محدودیت نرخ مشترک (`TASK-016`):** ذخیره‌ساز throttler روی جدول `UNLOGGED` Postgres.
- **کتابخانه آفلاین (`TASK-003`):** Service Worker دست‌نویس، IndexedDB (Dexie)، همگام‌سازی تدریجی `GET /clinical/offline/sync`،
  جستجو و نمایش مقاله و ماشین‌حساب بدون اینترنت در `/offline`، قفل پس از پایان اشتراک یا ۱۴ روز بدون همگام‌سازی.
- **اعلان پوش واقعی:** Web Push با VAPID، کلید عمومی از `GET /notifications/push-config`، دکمه فعال‌سازی در حساب کاربری.
- **جستجوی ترکیبی و دستیار هوشمند (`TASK-012`):** embedding با سرور OpenAI-compatible (bge-m3 محلی)، ادغام RRF کلیدواژه و بردار،
  دستیار RAG با حذف داده شخصی، پاسخ فقط با ارجاع معتبر، سقف روزانه، بازخورد و صف بازبینی ادمین. آماده اتصال به هر مدل سازگار با OpenAI.
- **ماشین‌حساب‌های بالینی اعلانی:** موتور عبارت امن در `packages/shared`، سازنده در پنل محتوا، انتشار فقط با آزمون‌های سبز،
  محاسبه آنی و آفلاین. **نشانک مقاله‌ها.**
- **پشتیبان‌گیری (`TASK-014`):** تصویر Postgres با WAL-G، آرشیو پیوسته WAL، پشتیبان روزانه رمزشده با نگهداری ۷ نسخه، کار
  `restore-check` (بازیابی کامل و بررسی توازن دفتر مالی).
- **پایش (`TASK-014`):** گزارش خطای 5xx، خطای کارهای پس‌زمینه و خطای مرورگر به GlitchTip (بدون SDK، با پاک‌سازی شماره‌ها)،
  `GET /health/ready`، صفحه‌های `error.tsx` و `global-error.tsx`، پشته Uptime Kuma + GlitchTip در `infra/monitoring`.
- **سرو HLS با Nginx `secure_link` (`TASK-017`):** playlist و قطعه‌ها مستقیم از دیسک؛ کلید AES از API.
- **آزمون بار (`TASK-018`):** اسکریپت k6 با چهار پروفایل و چهار سناریو، و `loadtest:seed` برای کاربران ساختگی.
- **سرویس embedding** در Docker Compose (پروفایل `embedding`).
- **مستندات:** `HANDOFF.md`، سند ماژول‌های `admin-security`، `offline-pwa`، `assistant-search`، `calculators`، بازنویسی
  `operations.md` (پشتیبان، پایش، آزمون بار)، ADR-0009 تا ADR-0013، گزارش `REPORT-base-v0.3.md`.

### تغییر
- **امضای لینک پخش ویدیو** از HMAC به قالب `secure_link_md5` Nginx (ADR-0012). لینک‌های صادرشده با نسخه 0.2 پس از انتشار
  نامعتبرند (حداکثر ۲ ساعت).
- پیکربندی Nginx به قالب `infra/nginx/templates/default.conf.template` منتقل شد (جای‌گذاری `HLS_LINK_SECRET`).
- مسیرهای ادمین برای نقش‌های `ADMIN_MFA_ROLES` پاسخ `403 MFA_ENROLLMENT_REQUIRED` / `MFA_REQUIRED` می‌دهند تا TOTP انجام شود.
- `GET /health` فیلد `release` دارد. استخر اتصال دیتابیس قابل تنظیم با `statement_timeout`.
- جستجوی بالینی فیلدهای `semantic` و `matchedBy` دارد.

### متغیرهای محیطی جدید
`RATE_LIMIT_STORE`، `DB_POOL_MAX`، `ADMIN_MFA_ROLES`، `ADMIN_MFA_TTL_HOURS`، `OFFLINE_MAX_DAYS`، `VAPID_PUBLIC_KEY`،
`VAPID_PRIVATE_KEY`، `VAPID_SUBJECT`، `LLM_BASE_URL`، `LLM_API_KEY`، `LLM_MODEL`، `LLM_TIMEOUT_MS`، `ASSISTANT_DAILY_LIMIT`،
`ASSISTANT_MAX_PASSAGES`، `ERROR_TRACKER_DSN`، `APP_RELEASE`، `HEALTH_MAX_QUEUE_BACKLOG`، `HLS_LINK_SECRET` (اجباری در production
و در Docker Compose)، `NEXT_PUBLIC_SW_DEV`، و برای Compose: `POSTGRES_MAX_CONNECTIONS`، `POSTGRES_SHARED_BUFFERS`، `WALG_*`،
`BACKUP_HOUR`، `WALG_RETAIN_FULL` (همه در `.env.example`).

### اسکیمای دیتابیس
- جدول‌های ماشین‌حساب و نشانک از `0001` وجود داشتند · `0003_admin_security`: `rate_limits` (UNLOGGED)، `admin_mfa`، `sessions.mfa_verified_at` ·
  `0004_assistant`: `assistant_queries`.

### وابستگی‌های جدید (با دلیل در ADRها)
`qrcode` (QR ثبت TOTP)، `web-push` (ارسال VAPID)، `dexie` (IndexedDB)، تصویر `michaelf34/infinity` (سرور embedding)،
WAL-G 3.0.7، `glitchtip`، `uptime-kuma`، `valkey` (فقط روی سرور پایش، صف داخلی GlitchTip).

## [0.2.0] — ۲۰۲۶-۱۲-۱۷ (PR #3، شاخه `claude/project-thread-0488jv`)

همه ماژول‌های نسخه اول به‌جز دستیار هوشمند و حالت آفلاین کامل. ۴۷ آزمون end-to-end روی Postgres واقعی + ۳۸ آزمون واحد.

### افزوده
- **امنیت و ادمین:** نقش‌ها و `RolesGuard` (شش نقش)، `audit_logs` برای همه تغییرات ادمین و مالی، helmet با CSP سخت، محدودیت نرخ سراسری، پاک‌سازی HTML سمت سرور.
- **محتوای بالینی (ادمین):** CRUD دسته‌ها (با جلوگیری از حلقه)، مقاله با قفل خوش‌بینانه (`expectedVersion`)، سابقه نسخه و بازگشت، ورود از Word، نمایه‌سازی جستجو در صف.
- **بانک آزمون و آزمون‌ساز:** آزمون کشوری/تألیفی، ساخت آزمون با فیلتر درس/سال/سختی/تعداد/زمان، «ثبت و مشاهده پاسخ» با قفل پاسخ، ذخیره پیشرفت، کارنامه به تفکیک درس، آمار درصد پاسخ صحیح (تجمیع هر ۱۵ دقیقه).
- **فلش‌کارت:** ورود `.apkg` (Anki، شامل cloze و تصویر/صدا)، مرور SM-2، همگام‌سازی آفلاین تکرارناپذیر با بازپخش لاگ‌ها به ترتیب زمان.
- **پرداخت و کیف پول:** رابط درگاه + درگاه آزمایشی، خرید اشتراک idempotent، callback امن با قفل ردیف، کد تخفیف (درصدی/مبلغی، سقف کل و هر کاربر، رزرو هم‌زمان‌امن)، خرید با کیف پول، شارژ کیف پول، هدیه تکمیل پروفایل (پیش‌فرض خاموش)، انقضای پرداخت‌های معلق، تطبیق مالی روزانه، UTM روی پرداخت، اعطای دستی دسترسی.
- **دوره‌ها:** آپلود ویدیو (جریانی، تا ۸ گیگ) ← تبدیل به HLS چندکیفیتی رمزگذاری‌شده AES-128 در worker، لینک پخش امضاشده کوتاه‌عمر، واترمارک شماره موبایل، ثبت پیشرفت ضدتقلب، آزمونک وسط ویدیو/پایان فصل، گواهی با شماره سریال، PDF با Gotenberg، استعلام عمومی گواهی.
- **پشتیبانی و اعلان:** تیکت با گفتگو، صف پشتیبانی، اعلان پیامکی/درون‌برنامه‌ای/پوش (رابط)، یادآوری پایان اشتراک.
- **زیرساخت:** فرایند جدای `worker` (pg-boss)، سرویس‌های `worker` و `gotenberg` و حجم `storage` در Docker Compose، ffmpeg در تصویر API، مسیرهای آپلود بزرگ و HLS در Nginx، رابط ذخیره‌سازی (`StorageProvider`)، کار پاک‌سازی شبانه.
- **وب:** صفحه‌های آزمون (اجرا، کارنامه، آزمون‌ساز)، فلش‌کارت، دوره و پخش‌کننده HLS، خرید و نتیجه پرداخت، شارژ کیف پول، پشتیبانی، استعلام گواهی، پنل مدیریت نقش‌محور (محتوا، مالی، پشتیبانی).
- **مستندات:** معماری، امنیت، عملیات، مرجع API (تولید خودکار)، سند هر ماژول، ADRها، گزارش تحویل.

### تغییر
- `GET /me` فهرست `roles` را هم برمی‌گرداند؛ `access.endsAt` پایان زنجیره پیوسته دوره‌ها است (اشتراکی که وسط آزمایشی خریده شده پس از آن شروع می‌شود).
- `SmsProvider` متد `sendText` گرفت (پیام‌های خدماتی).
- `LedgerService.post/spend` می‌توانند داخل تراکنش فراخواننده اجرا شوند.

### متغیرهای محیطی جدید
`STORAGE_DIR`، `PAYMENT_GATEWAY`، `PAYMENT_PENDING_TTL_MINUTES`، `WALLET_TOPUP_MIN_RIAL`، `WALLET_TOPUP_MAX_RIAL`،
`PROFILE_GIFT_RIAL`، `HLS_TOKEN_TTL_SECONDS`، `VIDEO_RENDITIONS`، `VIDEO_COMPLETE_RATIO`، `CERTIFICATE_ATTEMPT_POLICY`،
`GOTENBERG_URL` (همه در `.env.example` با توضیح).

### اسکیمای دیتابیس
بدون مهاجرت جدید: اسکیمای `0.1.0` از ابتدا برای این ماژول‌ها طراحی شده بود.

## [0.1.0] — ۲۰۲۶-۱۲-۱۷ (PR #3، commit اول)

### افزوده
- مونوریپو pnpm: `apps/api` (NestJS 12 + Drizzle)، `apps/web` (Next.js 16، RTL)، `packages/shared`.
- اسکیمای کامل دیتابیس (۴۰+ جدول)، مهاجرت‌ها، trigger تراز دفتر مالی.
- ورود با موبایل و OTP، سقف دو نشست با انتخاب نشست، آزمایشی سه‌روزه، پروفایل.
- دستیار بالینی: درخت دسته‌ها، جستجوی فارسی (tsvector + trigram)، نمایش مقاله برای مشترک.
- پلن‌های اشتراک، موجودی کیف پول، Docker Compose، CI.
