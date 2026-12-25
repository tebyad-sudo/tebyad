# راهنمای تحویل و ادامه کار (برای Antigravity و هر توسعه‌دهنده بعدی)

نسخه سند: `v1.2` · کد: `0.6.0` · ۲۰۲۶-۱۲-۲۵ · نویسنده: Claude

این سند نقطه شروع است. هدف: در کمتر از یک ساعت بدانید **چه ساخته شده، چطور، با چه قواعدی، و چه مانده**. کد و کامنت‌ها
انگلیسی‌اند؛ اسناد فارسی. قواعد الزامی عامل‌ها در [`/AGENTS.md`](../../AGENTS.md) است و بر این سند مقدم است.

## ۱. ترتیب خواندن (۴۵ دقیقه)

1. [`/AGENTS.md`](../../AGENTS.md) — قواعد سخت (داده واقعی، ادغام، رازها، مهاجرت، پول).
2. همین سند.
3. [`architecture.md`](architecture.md) — فرایندها، جریان‌ها، کارهای پس‌زمینه، کارایی.
4. [`security.md`](security.md) — نقش‌ها و همه کنترل‌ها با محل کد.
5. سند ماژولی که روی آن کار می‌کنید (جدول بخش ۳).
6. [`../analysis/02-decision-log.md`](../analysis/02-decision-log.md) — تصمیم‌های کسب‌وکار (`DEC-###`)؛ هر قاعده کسب‌وکاری در کد
   به یکی از این‌ها برمی‌گردد. قاعده‌ای که آنجا نیست را **خودتان تصمیم نگیرید**؛ در گزارش بپرسید.
7. [`../tasks/README.md`](../tasks/README.md) — دستورکارها و وضعیت.

## ۲. راه‌اندازی در ۱۰ دقیقه

```bash
pnpm install && pnpm build:shared
cp .env.example .env      # AUTH_PEPPER (openssl rand -base64 48)، HLS_LINK_SECRET (openssl rand -hex 32)، POSTGRES_PASSWORD
docker compose up -d db
pnpm db:migrate && pnpm db:seed
pnpm dev:api              # کد ورود در لاگ API: "OTP for 0912***: 12345"
pnpm dev:web              # http://localhost:3000 ؛ ادمین ساختگی 09120000000
```

ادمین در توسعه هم TOTP می‌خواهد (هر برنامه Authenticator)؛ برای کار سریع محلی `ADMIN_MFA_ROLES=` (خالی) در `.env`.

## ۳. نقشه کد

| بخش | API (`apps/api/src/modules/…`) | وب (`apps/web/src/…`) | سند | آزمون e2e |
|---|---|---|---|---|
| ورود، نشست، پروفایل | `auth`، `users` | `app/(auth)`، `app/account` | `security.md` | `auth` |
| محتوای بالینی و جستجو | `clinical` | `app/clinical` | `assistant-search.md` | `admin-clinical`، `domain` |
| آفلاین و پوش | `clinical` (sync)، `notifications` | `public/sw.js`، `lib/offline-db.ts`، `app/offline` | `offline-pwa.md` | `offline` |
| دستیار هوشمند | `assistant` | `app/assistant` | `assistant-search.md` | `assistant` |
| ماشین‌حساب و نشانک | `calculators`، `clinical/bookmarks.ts` | `app/calculators`، `components/calculator-form.tsx` | `calculators.md` | `calculators` |
| آزمون و آزمون‌ساز | `exams` | `app/exams` | `exams.md` | `exams` |
| فلش‌کارت | `flashcards` | `app/flashcards`، `lib/review-outbox.ts` | `flashcards.md` | `flashcards` |
| پرداخت، کیف پول، پلن | `payments`، `wallet`، `billing` | `app/plans`، `app/payments` | `payments.md` | `payments` |
| دوره، ویدیو، گواهی | `courses` | `app/courses`، `app/certificates` | `video-courses.md` | `courses` |
| پشتیبانی و اعلان | `support`، `notifications` (`alertStaff`، `renewal-funnel.service.ts`) | `app/support` | `support-notifications.md` | `support`، `renewal` |
| میز مطالعه، صندوق اعلان، گواهی‌ها، جستجوی بخش | `desk` (`section-search.ts`) | `app/desk`، `app/account/account-extras.tsx` | سند مرجع §7.2 | `analysis-gaps` |
| تغییر شماره موبایل، کد یکتا و بازیابی حساب | `account/change-mobile.module.ts`، `account/user-code.ts` | `app/account/account-extras.tsx` | `security.md` | `analysis-gaps` |
| داشبورد شاخص‌ها | `kpi` (`kpi-extra.ts`: LTV، جدول‌ها، عملیات ادمین) | `app/admin/kpi-admin.tsx` | سند مرجع §8.2، `DEC-078` | `panel` |
| ورود اکسل | `common/excel-rows.ts`، `exams/admin-exams.service.ts`، `flashcards/admin-flashcards.service.ts` | `app/admin/excel-import-admin.tsx` | `exams.md`، `flashcards.md` | `panel` |
| ناوبری اصلی | — | `components/app-nav.tsx`، `components/site-header.tsx` | `DEC-077` | — |
| امنیت ادمین | `admin`، `auth/roles.ts`، `ratelimit` | `app/admin/*` | `admin-security.md` | `admin` |
| پایش و سلامت | `monitoring`، `health` | `app/error.tsx`، `lib/report-error.ts` | `operations.md` §۷ | `monitoring` |
| انتقال سامانه قبلی | `src/legacy/*` (نگاشت، خواندن اکسل، importer، applier)، `src/db/legacy-*.ts`، `modules/legacy` (سرو رسانه) | `app/admin/users-admin.tsx` (سابقه) | `legacy-import.md`، ADR-0014 | `legacy-import` |
| زیرساخت مشترک | `jobs` (pg-boss)، `audit`، `storage`، `maintenance` | — | `architecture.md` | — |
| منطق خالص مشترک | `packages/shared/src` (نمره آزمون، SM-2، گواهی، پول، فارسی، ماشین‌حساب) | همان | — | `*.spec.ts` |
| زیرساخت | `docker-compose.yml`، `infra/postgres` (WAL-G)، `infra/nginx/templates`، `infra/monitoring` | | `operations.md` | — |
| آزمون بار | `loadtest/k6/tebyad.js`، `apps/api/src/db/loadtest-seed.ts` | | `operations.md` §۸ | — |

## ۴. الگوهایی که همه‌جا تکرار شده‌اند (همین‌ها را ادامه دهید)

| الگو | چطور | نمونه |
|---|---|---|
| ورودی | اسکیمای Zod در `*.schemas.ts` و `@Body({ schema })`، `@Query({ schema })`، `@Param('id', { schema: z.uuid() })` | `exams.controller.ts` |
| خطا | `throw new ApiError(HttpStatus.X, 'CODE', 'پیام فارسی')`؛ وب بر اساس `code` تصمیم می‌گیرد | `common/errors.ts` |
| دسترسی | پیش‌فرض ورود لازم؛ `@Public()` برای عمومی؛ `@Roles('content_admin')` روی کنترلر ادمین؛ `AccessService.requireActive` برای محتوای پولی (`402`) | `common-access.ts` |
| تراکنش و قفل | `db.transaction` + `.for('update')` روی ردیف؛ کلید یکتا برای idempotency | `payments.service.ts` |
| پول | فقط `LedgerService` (دفتر دوطرفه، trigger در دیتابیس) | `wallet/ledger.service.ts` |
| کار سنگین | `JobsService.send('queue', data)` در API، handler در worker با `JOBS_MODE=worker` | `courses/video-transcoder.ts` |
| ممیزی | `AuditService.log({ actorUserId, action, entityType, entityId, before, after, ip }, tx)` برای هر تغییر ادمین یا مالی | `admin-users.service.ts` |
| سرویس بیرونی | کلاس انتزاعی + provider کارخانه‌ای بر اساس env | `payments/gateway.ts`، `auth/sms.ts`، `assistant/llm.ts`، `storage/storage.ts` |
| تنظیمات | هر متغیر جدید در `config/env.ts` (Zod با پیش‌فرض امن) **و** `.env.example` با توضیح | `config/env.ts` |
| HTML ادمین | `sanitizeHtml` پیش از ذخیره | `common/sanitize.ts` |
| متن فارسی جستجوشدنی | `normalizePersian` هنگام نوشتن و پرسیدن | `clinical/search-text.ts` |
| وب | صفحه سرور کوچک + مؤلفه کلاینت؛ `api()` از `lib/api.ts`؛ `useSearchParams` داخل `Suspense`؛ کلاس‌های منطقی RTL (`ms-`/`me-`) | `app/exams/` |

### دستور ساخت یک قابلیت جدید

1. اسکیما در `apps/api/src/db/schema/<area>.ts` ← `cd apps/api && pnpm db:generate --name <name>` ← فایل SQL جدید را commit کنید
   (هرگز مهاجرت قبلی را ویرایش نکنید).
2. ماژول: `modules/<feature>/{<feature>.module.ts, *.service.ts, *.controller.ts, *.schemas.ts}` و افزودن به `app.module.ts`
   (worker همان `AppModule` را بدون HTTP بالا می‌آورد؛ handler صف را در سرویس (مثل `courses/video-transcoder.ts`) با `JobsService.handle(QUEUES.x, fn, cron?)` ثبت کنید؛ نام صف در `QUEUES`).
3. منطق خالص مشترک ← `packages/shared` + آزمون واحد؛ سپس `pnpm build:shared`.
4. آزمون e2e در `apps/api/test/<feature>.e2e-spec.ts` (از `test/helpers.ts`: `loginAs…`، `bearer`). موبایل‌ها `0999…`.
5. صفحه وب در `apps/web/src/app/<route>/`.
6. سند: سند ماژول در `docs/engineering/`، یک خط در `CHANGELOG.md` زیر `[Unreleased]`، `pnpm docs:api` (مرجع مسیرها).
7. بررسی کامل (بخش ۶) و گزارش `docs/reports/REPORT-TASK-###.md`.

## ۵. آنچه منتظر داده یا تصمیم مالک است (نقطه دقیق اتصال)

همه این‌ها **رابط و پیش‌فرض امن** دارند؛ فقط آداپتر یا مقدار لازم است.

| مورد | منتظر | کجا وصل می‌شود | کار لازم |
|---|---|---|---|
| درگاه پرداخت | ✅ زرین‌پال ساخته و آزموده شد (`DEC-063`)؛ منتظر **کد پذیرنده** | `.env`: `PAYMENT_GATEWAY=zarinpal`، `ZARINPAL_MERCHANT_ID`، `ZARINPAL_SANDBOX` | یک خرید آزمایشی در sandbox، سپس کلید اصلی؛ [`payments.md`](payments.md) §۷ |
| پیامک | ✅ کاوه‌نگار و ملی پیامک ساخته شدند (`DEC-064`)؛ منتظر **کلید/رمز و قالب OTP** | `.env`: `SMS_PROVIDERS=kavenegar,melipayamak`، `KAVENEGAR_API_KEY`، `KAVENEGAR_OTP_TEMPLATE`، `MELIPAYAMAK_USERNAME/PASSWORD/OTP_BODY_ID` | ثبت قالب OTP در پنل هر دو سرویس با متغیر `token` |
| مدل زبانی دستیار | AvalAI (`DEC-065`)؛ منتظر **کلید** | `.env`: `LLM_BASE_URL=https://api.avalai.ir/v1`، `LLM_API_KEY`، `LLM_MODEL` | هیچ کدی لازم نیست (سازگار با OpenAI) |
| کلید VAPID پوش | فقط تولید روی سرور | `.env` | `npx web-push generate-vapid-keys` |
| انتقال سامانه قبلی | ✅ کد آماده و آزموده (`TASK-013`)؛ منتظر **اجازه مالک برای اجرا روی سرور** و **فایل‌های رسانه سرور قبلی** | `src/legacy/*`، `pnpm --filter api legacy:import` و `legacy:media`؛ [`legacy-import.md`](legacy-import.md) | اجرای دو فرمان روی سرور پس از پشتیبان‌گیری؛ نام‌گذاری کانال‌های طب‌تیوب بی‌مشخصات و انتشار دوره‌ها در پنل؛ **خروجی هرگز وارد git نشود** |
| محتوای نمونه مالک | ✅ همه قالب‌ها خوانده می‌شوند ([`REPORT-sample-content.md`](../reports/REPORT-sample-content.md))؛ منتظر **سرور** و اصلاح موردهای محتوایی | پنل ← محتوا | ورود همان پوشه‌ها از پنل روی سرور؛ **فایل‌ها هرگز وارد git نشوند** |
| ذخیره‌ساز فایل S3 | مالک فضای ابری اصلی را می‌خرد (`DEC-086`، `operations.md` §۱۰) | `storage/storage.ts` | `extends StorageProvider`؛ بازطراحی سرو HLS پشت CDN (ADR-0012) |
| مقادیر کسب‌وکار | ✅ قابل تغییر در پنل («تنظیمات»، فقط `super_admin`): آزمایشی، هدیه پروفایل (۰)، حد شارژ کیف پول (بدون سقف)، آزمون رایگان و پاسخ تشریحی اشتراکی، قیف تمدید (۵/۳/۲۰٪/۳/۵۰٪/۷ روز، فرجه ۳ ساعت)، پیامک تیکت به پشتیبان. سقف تلاش هر آزمونک هنگام ساخت (خالی = نامحدود) | `app_settings`، `quizzes.max_attempts`؛ در `.env`: `VIDEO_RENDITIONS` (۷۲۰)، `VIDEO_COMPLETE_RATIO`، `ASSISTANT_DAILY_LIMIT`، `OFFLINE_MAX_DAYS` | — |
| محتوای بالینی واقعی | ۱۰۰۰ تا ۳۰۰۰ فایل Word (`DEC-084`) | پنل ← محتوا ← «ورود یک پوشه کامل» (زیرپوشه = دسته) | تصویرهای EMF/WMF پیش از ورود PNG شوند؛ پس از بازبینی، انتشار |
| نام ۱۴ کانال طب‌تیوب و رسانه سرور قبلی | فایل اکسل مالک (`DEC-086`) | `legacy-media.ts` | نام‌گذاری کانال‌ها و اجرای `legacy:media` روی سرور |
| قیمت یک‌ماهه و شش‌ماهه | تأیید نهایی مالک (`DEC-083`) | پنل ← مالی ← پلن‌ها | تغییر قیمت در پنل |
| هویت بصری | لوگو، آیکون PWA، قالب گواهی | `apps/web/src/app/manifest.ts`، `public/`، `courses/certificate-renderer.ts` | جایگزینی فایل‌ها |
| زیرساخت واقعی | مالک دامنه دارد؛ سرور تست، سرور اصلی و دو فضای ابری را می‌خرد (`DEC-086`) | `.env` سرور و `infra/` | طبق `operations.md` §۱۰؛ **فقط با اجازه مالک** |
| خصوصی کردن مخزن | کار مالک، پیش از انتشار (`DEC-086`) | GitHub ← Settings ← General ← Danger Zone ← Change visibility | — |

## ۶. بررسی پیش از هر PR

```bash
pnpm build:shared
pnpm lint && pnpm typecheck && pnpm test
sudo pg_ctlcluster 16 main start   # یا docker compose up -d db
pnpm --filter api test:e2e          # حدود ۱۴۰ آزمون، ۱ تا ۲ دقیقه؛ ffmpeg لازم است
pnpm --filter web build
node scripts/web-smoke.mjs          # تست مرورگری همه صفحه‌ها؛ پیش‌نیاز در test-matrix.md §۳
```

کدام تست کدام بخش و کدام معیار پذیرش سند مرجع را پوشش می‌دهد: [`test-matrix.md`](test-matrix.md).

CI (`.github/workflows/ci.yml`) همین‌ها را روی Postgres با pgvector اجرا می‌کند و یکسان بودن اسکیما و مهاجرت را بررسی می‌کند.

## ۷. محدودیت‌ها و بدهی فنی شناخته‌شده

- قفل آفلاین سمت مرورگر است (کاربر فنی می‌تواند IndexedDB را بخواند)؛ عمداً، چون DRM در دامنه نیست (`DEC-043`).
- آزمون آفلاین و پوش فقط در Chromium انجام شده؛ اندروید (TWA) و آیفون واقعی مانده.
- اندازه‌گیری ظرفیت واقعی (k6 پروفایل `peak`/`stress`) باید روی سخت‌افزار سرور اصلی انجام شود؛ اجرای محلی ۸۵۰ کاربر در `REPORT-base-v0.5.md`.
- محصولات نمونه «(نمونه)» پیش از انتشار عمومی حذف یا جایگزین شوند (`DEC-067`).
- `tech_admin` مسیر اختصاصی جز داشبورد فنی ندارد؛ `ads_admin` بخش «مارکتینگ» (وفاداری، ثبت هزینه تبلیغات) و داشبورد دارد (`DEC-080`).
- فهرست سطح وفاداری روی کل کاربران حساب می‌شود (بدون جدول میانی)؛ برای ۱۰۰ هزار کاربر چند ثانیه طول می‌کشد. اگر کند شد، نتیجه شبانه در جدول ذخیره شود.
- تصویرهای داخل مطلب بالینی با آدرس هش عمومی‌اند (مثل گالری)؛ متن مطلب بخش محافظت‌شده است.
- قالب PDF گواهی و آیکون‌ها موقت‌اند.
- آپلود ویدیو قابل ادامه (tus) نیست؛ برای اینترنت ضعیف ادمین پیشنهاد شده.
- تصویر Docker نسخه 0.3 در محیط ابری کامل ساخته نشده (فقط تصویر Postgres/WAL-G و Nginx و پایش اجرا و آزمون شدند)؛ یک بار
  `docker compose up --build` روی سرور واقعی بررسی شود.

## ۸. چطور با Claude کار کنید

Claude نقش معمار و بازبین را دارد: پیش از هر دستورکار فایل `docs/tasks/TASK-###.md` را با معیار پذیرش می‌نویسد، PR را روی
GitHub بازبینی می‌کند و گزارش‌ها را می‌خواند. مالک (Ahmad) تنها کسی است که ادغام و استقرار می‌کند.
