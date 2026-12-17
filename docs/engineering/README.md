# مهندسی: ساختار کد

نسخه سند: `v0.2` · کد: `0.2.0` · تاریخ: ۲۰۲۶-۱۲-۱۷ · وضعیت: **همه ماژول‌های نسخه اول به‌جز دستیار هوشمند و آفلاین کامل**

## اسناد

| سند | محتوا |
|---|---|
| [`architecture.md`](architecture.md) | معماری پیاده‌شده، فرایندها، کارهای پس‌زمینه، کارایی و ظرفیت |
| [`security.md`](security.md) | ماتریس نقش‌ها و همه کنترل‌های امنیتی با محل کد |
| [`operations.md`](operations.md) | راه‌اندازی Docker و محلی، آزمون‌ها، متغیرها، کارهای روزمره، انتشار |
| [`api-reference.md`](api-reference.md) | قراردادهای API و فهرست کامل ۱۰۰ مسیر |
| [`exams.md`](exams.md) · [`flashcards.md`](flashcards.md) · [`payments.md`](payments.md) · [`video-courses.md`](video-courses.md) · [`support-notifications.md`](support-notifications.md) | سند هر ماژول |
| [`legacy-import.md`](legacy-import.md) | انتقال کاربران نسخه قبل |
| [`versioning.md`](versioning.md) | سیاست نسخه‌گذاری کد، دیتابیس، API و اسناد |
| [`../adr/`](../adr/README.md) | تصمیم‌های فنی ماندگار |
| [`../../CHANGELOG.md`](../../CHANGELOG.md) | تاریخچه نسخه‌ها |

## ۱. لایه‌ها

| لایه | محل | توضیح |
|---|---|---|
| منطق مشترک | `packages/shared/src` | توابع خالص سرور و مرورگر (نمره، SM-2، گواهی، پول، فارسی) با آزمون واحد |
| اسکیمای دیتابیس | `apps/api/src/db/schema/*.ts` | منبع حقیقت؛ مهاجرت‌ها از آن تولید می‌شوند |
| مهاجرت‌ها | `apps/api/src/db/migrations/*.sql` | هرگز ویرایش نمی‌شوند |
| ماژول‌های API | `apps/api/src/modules/<feature>/` | کنترلر + سرویس + اسکیمای Zod |
| worker | `apps/api/src/worker.ts` | همان ماژول‌ها بدون HTTP، برای کارهای صف |
| وب | `apps/web/src/app/` | صفحه‌ها؛ `components/` و `lib/` مشترک |
| زیرساخت | `docker-compose.yml`، `infra/` | Postgres، migrate، api، worker، web، gotenberg، nginx |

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
| `DEC-060`/`DEC-061` انتقال داده قبلی | جداول `legacy_*`؛ [`legacy-import.md`](legacy-import.md) | — |

## ۳. وضعیت آزمون (این نسخه)

۴۷ آزمون end-to-end روی Postgres واقعی (۸ فایل)، ۷ آزمون واحد API، ۳۱ آزمون واحد `shared`؛ lint و typecheck تمیز؛ ساخت API و
وب موفق؛ جریان کامل در مرورگر (ورود، آزمون، فلش‌کارت، پخش ویدیوی رمزدار با واترمارک، خرید با درگاه آزمایشی، تیکت، پنل مدیریت)
با Playwright بررسی شد.

## ۴. مانده‌ها

فهرست در [`../tasks/README.md`](../tasks/README.md) و گزارش تحویل [`../reports/REPORT-base-v0.2.md`](../reports/REPORT-base-v0.2.md).
