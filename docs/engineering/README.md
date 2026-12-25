# مهندسی: ساختار کد

نسخه سند: `v0.3` · کد: `0.3.0` · تاریخ: ۲۰۲۶-۱۲-۱۸ · وضعیت: **همه بخش‌های نسخه اول؛ فقط آداپترهای منتظر انتخاب مالک مانده‌اند**

> **تازه‌وارد هستید؟ از [`HANDOFF.md`](HANDOFF.md) شروع کنید.**

## اسناد

| سند | محتوا |
|---|---|
| [`HANDOFF.md`](HANDOFF.md) | **نقطه شروع:** نقشه کد، الگوها، دستور ساخت قابلیت، موارد منتظر مالک با محل دقیق اتصال |
| [`architecture.md`](architecture.md) | معماری پیاده‌شده، فرایندها، کارهای پس‌زمینه، کارایی و ظرفیت |
| [`security.md`](security.md) | ماتریس نقش‌ها و همه کنترل‌های امنیتی با محل کد |
| [`operations.md`](operations.md) | راه‌اندازی، آزمون‌ها، متغیرها، کارهای روزمره، پشتیبان‌گیری WAL-G، پایش، آزمون بار، انتشار |
| [`api-reference.md`](api-reference.md) | قراردادهای API و فهرست کامل ۱۳۲ مسیر |
| [`exams.md`](exams.md) · [`flashcards.md`](flashcards.md) · [`payments.md`](payments.md) · [`video-courses.md`](video-courses.md) · [`support-notifications.md`](support-notifications.md) · [`admin-security.md`](admin-security.md) · [`offline-pwa.md`](offline-pwa.md) · [`assistant-search.md`](assistant-search.md) · [`calculators.md`](calculators.md) | سند هر ماژول |
| [`legacy-import.md`](legacy-import.md) | انتقال کاربران نسخه قبل |
| [`catalog.md`](catalog.md) | کاتالوگ محصولات (دوره، کانال، پادکست، کتاب، فلش‌کارت)، دسترسی، خرید تکی، پنل محصولات |
| [`versioning.md`](versioning.md) | سیاست نسخه‌گذاری کد، دیتابیس، API و اسناد |
| [`../adr/`](../adr/README.md) | تصمیم‌های فنی ماندگار |
| [`../../CHANGELOG.md`](../../CHANGELOG.md) | تاریخچه نسخه‌ها |

## ۱. لایه‌ها

| لایه | محل | توضیح |
|---|---|---|
| منطق مشترک | `packages/shared/src` | توابع خالص سرور و مرورگر (نمره، SM-2، گواهی، پول، فارسی، ماشین‌حساب) با آزمون واحد |
| اسکیمای دیتابیس | `apps/api/src/db/schema/*.ts` | منبع حقیقت؛ مهاجرت‌ها از آن تولید می‌شوند |
| مهاجرت‌ها | `apps/api/src/db/migrations/*.sql` | هرگز ویرایش نمی‌شوند |
| ماژول‌های API | `apps/api/src/modules/<feature>/` | کنترلر + سرویس + اسکیمای Zod |
| worker | `apps/api/src/worker.ts` | همان ماژول‌ها بدون HTTP، برای کارهای صف |
| وب | `apps/web/src/app/` | صفحه‌ها؛ `components/` و `lib/` مشترک |
| زیرساخت | `docker-compose.yml`، `infra/` | Postgres+WAL-G، migrate، api، worker، web، gotenberg، nginx، backup، embedding؛ پایش در `infra/monitoring` |
| آزمون بار | `loadtest/` | k6 |

## ۲. نقشه تصمیم‌ها به کد

| تصمیم | پیاده‌سازی | آزمون |
|---|---|---|
| `DEC-010`..`DEC-012` ورود OTP، آزمایشی، سقف دو نشست | `modules/auth`، `users.service.ts` | `auth.e2e-spec.ts` |
| `DEC-020`..`DEC-023` دسته‌ها، جستجو، انتشار با سابقه | `modules/clinical` | `domain`، `admin-clinical.e2e-spec.ts` |
| `DEC-026` ورود Word | `clinical/word-import.ts` | `admin-clinical.e2e-spec.ts` |
| `DEC-030`..`DEC-034` آزمون و آزمون‌ساز | `modules/exams`، `shared/exam-scoring.ts` | `exams.e2e-spec.ts`، `shared.spec.ts` |
| `DEC-035` فلش‌کارت Anki و SM-2 آفلاین | `modules/flashcards`، `shared/sm2.ts`، `web/lib/review-outbox.ts` | `flashcards.e2e-spec.ts` |
| `DEC-040`..`DEC-044` دوره، HLS، حفاظت ویدیو | `modules/courses` | `courses.e2e-spec.ts` |
| `DEC-042` گواهی | `shared/certificate.ts`، `courses.service.ts`، `certificate-renderer.ts` | `courses.e2e-spec.ts` |
| `DEC-050`..`DEC-055` پرداخت، تخفیف، کیف پول، تطبیق، UTM، پلن | `modules/payments`، `wallet`، `billing` | `payments`، `domain.e2e-spec.ts` |
| `DEC-025` دستیار هوشمند فقط با منبع، بدون ارسال داده شخصی | `modules/assistant`، `clinical/embedding.ts` | `assistant.e2e-spec.ts` |
| ردیف ۱۸ معماری: ماشین‌حساب اعلانی | `shared/calculator.ts`، `modules/calculators` | `calculator.spec.ts`، `calculators.e2e-spec.ts` |
| `TASK-003` آفلاین | `public/sw.js`، `lib/offline-db.ts`، `clinical/offline sync` | `offline.e2e-spec.ts` |
| `TASK-019` امنیت ادمین | `modules/admin`، `auth/roles.ts` | `admin.e2e-spec.ts`، `totp.spec.ts` |
| `TASK-014` پشتیبان و پایش | `infra/postgres`، `modules/monitoring`، `health` | `monitoring.e2e-spec.ts` + آزمون بازیابی دستی |
| `DEC-060`/`DEC-061` انتقال داده قبلی | جداول `legacy_*`؛ [`legacy-import.md`](legacy-import.md) | — |

## ۳. وضعیت آزمون (این نسخه)

۶۲ آزمون end-to-end روی Postgres واقعی (۱۳ فایل)، ۲۴ آزمون واحد API، ۳۷ آزمون واحد `shared`؛ lint و typecheck تمیز؛ ساخت API و
وب موفق (۲۲ مسیر وب). علاوه بر آن: آفلاین در Chromium با قطع شبکه، بازیابی کامل WAL-G، Nginx `secure_link` با امضای واقعی،
ارسال خطا به GlitchTip واقعی، و اجرای k6 (۸۵ کاربر هم‌زمان، بدون خطا) دستی بررسی شدند.

## ۴. مانده‌ها

فقط موارد منتظر مالک: [`HANDOFF.md`](HANDOFF.md#۵-آنچه-منتظر-داده-یا-تصمیم-مالک-است-نقطه-دقیق-اتصال)، فهرست کارها
[`../tasks/README.md`](../tasks/README.md) و گزارش تحویل [`../reports/REPORT-base-v0.3.md`](../reports/REPORT-base-v0.3.md).
