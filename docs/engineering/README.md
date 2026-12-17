# مهندسی: ساختار کد پایه

نسخه: `v0.1` · تاریخ: ۲۰۲۶-۱۲-۱۷ · وضعیت: **پایه اولیه؛ برای ادامه توسط Antigravity**

این سند نشان می‌دهد پایه کد چه چیزهایی دارد، هر تصمیم کسب‌وکار (`DEC-###`) کجای کد پیاده شده، و چه چیزهایی عمداً باقی مانده است.

## ۱. لایه‌ها

| لایه | محل | توضیح |
|---|---|---|
| منطق مشترک | `packages/shared/src` | توابع خالص که هم سرور و هم مرورگر (حالت آفلاین) لازم دارند؛ با آزمون واحد |
| اسکیمای دیتابیس | `apps/api/src/db/schema/*.ts` | منبع حقیقت ساختار داده؛ مهاجرت‌ها از آن تولید می‌شوند |
| مهاجرت‌ها | `apps/api/src/db/migrations/*.sql` | SQL خام، بازبینی‌شده در PR؛ هرگز ویرایش نمی‌شوند |
| ماژول‌های API | `apps/api/src/modules/<feature>/` | کنترلر + سرویس + اسکیمای Zod برای ورودی |
| وب | `apps/web/src/app/` | صفحه‌ها (App Router)؛ کامپوننت‌های مشترک در `src/components` |
| زیرساخت | `docker-compose.yml`، `infra/` | Postgres (pgvector)، مهاجرت، API، وب، Nginx |

## ۲. نقشه تصمیم‌ها به کد

| تصمیم | پیاده‌سازی | آزمون |
|---|---|---|
| `DEC-010` ورود موبایل + OTP، آزمایشی ۳ روزه | `modules/auth/otp.service.ts`، `users.service.ts#findOrCreateByMobile` | `test/auth.e2e-spec.ts` |
| `DEC-011`/`DEC-012` سقف ۲ نشست و انتخاب نشست برای بستن | `modules/auth/session.service.ts` (قفل ردیف کاربر + بلیت ۵ دقیقه‌ای)، صفحه `/login` | `auth.e2e-spec.ts` |
| `DEC-013` بدون حذف دائمی | `users.status` و `deactivated_at`؛ نشست کاربر غیرفعال پذیرفته نمی‌شود | — |
| `DEC-020`/`DEC-021` دسته‌بندی درختی و جستجوی سراسری/درون‌بخشی | `modules/clinical/clinical.service.ts` | `domain.e2e-spec.ts` |
| `DEC-022` همه دسته‌های بالینی آفلاین | ستون `clinical_categories.available_offline` (پیش‌فرض true)؛ خود سازوکار آفلاین هنوز ساخته نشده | — |
| `DEC-023` انتشار بدون تأیید دوم | جدول `clinical_article_revisions` برای سابقه کامل و بازگشت سریع | — |
| `DEC-030`..`DEC-034` آزمون | جداول `exams`، `questions`، `exam_attempts`، `attempt_answers`؛ محاسبه نمره در `shared/exam-scoring.ts` | `shared.spec.ts` |
| `DEC-035` فلش‌کارت SM-2 آفلاین | `shared/sm2.ts`؛ جداول `flashcard_*` با `client_review_id` برای همگام‌سازی تکرارناپذیر | `shared.spec.ts` |
| `DEC-041`/`DEC-042` دوره و گواهی | جداول `courses`، `quizzes`، `video_progress`، `certificates`؛ شرط گواهی در `shared/certificate.ts` | `shared.spec.ts` |
| `DEC-051`..`DEC-053` کیف پول و دفتر مالی | دفتر دوطرفه `ledger_*`، `modules/wallet/ledger.service.ts`؛ تراز صفر و فقط‌افزودنی با trigger در `0002_ledger_balance.sql` | `domain.e2e-spec.ts` |
| `DEC-054` UTM تا سطح تراکنش | جدول `utm_touches` و `payments.utm_touch_id` | — |
| `DEC-055` پلن‌ها با سابقه قیمت | `subscription_plans` + `plan_prices`؛ `GET /api/plans` | `domain.e2e-spec.ts` |
| `DEC-060`/`DEC-061` انتقال داده قبلی | جداول `legacy_*`؛ اتصال خودکار در اولین ورود؛ [`legacy-import.md`](legacy-import.md) | — |

یافته‌های فنی بخش آخر `03-architecture.md` همه در اسکیمای جدید رعایت شده‌اند: دوره‌های اشتراک جدا، پاسخ آزمون وابسته به نوبت، جدول قطعه‌های RAG با بردار ۱۰۲۴ بعدی، `ORDER BY` پیش از `LIMIT` در جستجو، پیام تیکت، سابقه تغییر محتوا و قیمت، ثبت هر مصرف کد تخفیف، تجمیع دوره‌ای درصد پاسخ صحیح، و کلید خارجی صریح + کلید idempotency در پرداخت.

## ۳. API موجود

همه مسیرها زیر `/api` هستند و به‌جز موارد «عمومی» ورود لازم دارند.

| مسیر | توضیح |
|---|---|
| `GET /health` (عمومی) | سلامت سرویس و دیتابیس |
| `POST /auth/otp/request` (عمومی) | ارسال کد؛ محدودیت فاصله ارسال و سقف ساعتی |
| `POST /auth/otp/verify` (عمومی) | ورود؛ پاسخ `logged_in` یا `session_limit` با فهرست نشست‌ها |
| `POST /auth/sessions/replace` (عمومی) | بستن نشست انتخابی و ورود با بلیت |
| `POST /auth/logout` | خروج |
| `GET /me`، `PATCH /me` | پروفایل و وضعیت دسترسی |
| `GET /me/sessions`، `DELETE /me/sessions/:id` | نشست‌های فعال |
| `GET /me/wallet` | موجودی کیف پول (ریال، رشته) |
| `GET /clinical/categories` (عمومی) | درخت دسته‌ها |
| `GET /clinical/search?q=&categoryId=` | جستجوی کلیدواژه‌ای |
| `GET /clinical/articles/:id` | متن مطلب؛ فقط با اشتراک فعال (کد `402`) |
| `GET /plans` (عمومی) | پلن‌های فعال با قیمت جاری |

خطاها همیشه `{ statusCode, code, message }` هستند؛ `message` فارسی و قابل نمایش است.

## ۴. امنیت پایه

- کد OTP، توکن نشست و بلیت ورود فقط به‌صورت HMAC با `AUTH_PEPPER` ذخیره می‌شوند.
- توکن نشست در کوکی `httpOnly` و `SameSite=Lax`؛ در production باید `COOKIE_SECURE=true` باشد.
- همه مسیرها به‌صورت پیش‌فرض ورود می‌خواهند (`AuthGuard` سراسری).
- ارائه‌دهنده پیامک `console` در production رد می‌شود.

## ۵. عمداً انجام‌نشده (دستورکارهای بعدی)

فهرست کامل در [`../tasks/README.md`](../tasks/README.md). مهم‌ترین‌ها: درگاه پرداخت و خرید اشتراک، پنل ادمین و ورود Word/Anki، حالت آفلاین (Serwist + Dexie)، آزمون و آزمون‌ساز (API و صفحه‌ها)، فلش‌کارت، ویدیو HLS، جستجوی معنایی و دستیار هوشمند، پیامک واقعی، پشتیبان‌گیری و پایش.

## ۶. نکته محیط ساخت

تصاویر Docker در محیط ابری Claude فقط با گواهی پروکسی همان محیط ساخته شدند (این تغییر در مخزن نیست). روی سیستم معمولی یا سرور، `docker compose up -d --build` بدون تغییر کار می‌کند.
