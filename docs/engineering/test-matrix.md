# نقشه تست‌ها: هر بخش نرم‌افزار کجا تست می‌شود

نسخه سند: `v1.0` · ۲۰۲۶-۱۲-۲۵ · نسخه کد 0.9.0

سه لایه تست داریم. همه با داده ساختگی (موبایل‌های `0999…`) اجرا می‌شوند و هیچ داده واقعی در آن‌ها نیست.

| لایه | محل | اجرا | تعداد (0.9.0) |
|---|---|---|---|
| منطق خالص مشترک | `packages/shared/src/*.spec.ts` | `pnpm test` | ۴۵ |
| واحد API | `apps/api/src/**/*.spec.ts` | `pnpm test` | ۷۵ |
| واحد وب | `apps/web/src/test/*.test.ts` | `pnpm test` | ۵ |
| یکپارچه API روی Postgres واقعی | `apps/api/test/*.e2e-spec.ts` | `pnpm --filter api test:e2e` | ۱۳۸ در ۲۵ فایل |
| مرورگر (همه صفحه‌ها، موبایل و دسکتاپ) | `scripts/web-smoke.mjs` | پایین §۳ | ۷۴ بررسی |

## ۱. ماتریس پذیرش سند مرجع (§۱۱)

| شناسه | معیار | تست |
|---|---|---|
| `AUTH-01` | ورود فقط با موبایل و OTP، کد یکتای ثابت، ۳ روز آزمایشی | `acceptance` (AUTH-01)، `auth` |
| `AUTH-02` | محدودیت نشست | `auth` («allows 2 sessions…»). طبق `DEC-011` دو نشست بدون تفکیک موبایل/لپ‌تاپ |
| `PAY-01` | تأیید سرور به سرور، بدون ثبت مضاعف، تجمیع مدت، بازیابی با کد یکتا | `zarinpal`، `payments`، `catalog`، `acceptance` (PAY-01) |
| `PAY-02` | یادآوری ۵ روز، کد ۲۰٪ و ۵۰٪، فرجه ۳ ساعته | `renewal` |
| `CLIN-01` | جستجوی ترکیبی، ترتیب بازدید، ثبت جستجوی بی‌نتیجه | `assistant`، `clinical-browse`، `domain` |
| `CLIN-02` | مطالعه آفلاین، ضدکپی | `offline` (API)؛ ضدکپی در `components/protected-content.tsx` و بررسی مرورگری |
| `CLIN-03` | استناد به منابع طبیاد؛ پیام دقیق «اطلاعات کافی در منابع طبیاد یافت نشد» | `assistant`، `acceptance` (CLIN-03) |
| `FLSH-01` | SM-2، میز مطالعه درهم، سینک | `flashcards`، `packages/shared` (SM-2) |
| `EXAM-01` | آزمون و درصد گزینه‌ها رایگان، پاسخ تشریحی قفل | `exams` (EXAM-01)، بررسی مرورگری «ثبت و مشاهده پاسخ» |
| `VID-01` | پخش امن با واترمارک، ذخیره ثانیه، دسترسی پس از خرید، گواهی پس از تکمیل | `courses` |
| `ADM-01` | مدیر فنی و محتوا بدون آمار مالی، اکسل، پیامک پشتیبان، شاخص‌ها و خروجی | `acceptance` (ADM-01)، `panel`، `owner-answers`، `analysis-gaps` |

## ۲. بخش به بخش

| بخش | فایل‌های تست e2e |
|---|---|
| ورود، نشست، پروفایل، تغییر شماره، کد یکتا | `auth`، `domain`، `analysis-gaps`، `acceptance` |
| دستیار بالینی، جستجو، آفلاین، ماشین‌حساب، نشانک | `clinical-browse`، `admin-clinical`، `assistant`، `offline`، `calculators` |
| آزمون و آزمون‌ساز، ورود اکسل و Word سؤال | `exams`، `panel`، `analysis-gaps` |
| فلش‌کارت (Anki، اکسل، SM-2، میز) | `flashcards`، `panel` |
| دوره، ویدیو، کوییز، گواهی | `courses` |
| کاتالوگ، کتاب، پادکست، کانال | `catalog`، `catalog-media`، `admin-catalog` |
| پرداخت، کیف پول، تخفیف، زرین‌پال، بازیابی پرداخت | `payments`، `zarinpal`، `owner-answers` |
| تمدید و اعلان، پشتیبانی، CSAT | `renewal`، `support`، `panel`، `owner-answers` |
| پنل، نقش‌ها، TOTP، تنظیمات، داشبورد | `admin`، `settings`، `panel`، `analysis-gaps`، `acceptance` |
| انتقال سامانه قبلی | `legacy-import` |
| پایش و سلامت | `monitoring` |

## ۳. تست مرورگری (`scripts/web-smoke.mjs`)

API ساخته‌شده و سرور production وب (همان چیدمان `apps/web/Dockerfile`) را روی یک دیتابیس یک‌بارمصرف بالا می‌آورد، از
صفحه واقعی ورود وارد می‌شود (کد از لاگ پیامک کنسولی API خوانده می‌شود) و روی گوشی (Pixel 7) و دسکتاپ:

- همه صفحه‌ها را برای مهمان و کاربر باز می‌کند: نبودِ صفحه خطا، نبودِ خطای JavaScript، نبودِ خطای ۵xx در API، و نبودِ
  اسکرول افقی روی گوشی (چیدمان راست‌به‌چپ)؛
- جستجوی بالینی، شروع آزمون، سربرگ سؤال، «ثبت و مشاهده پاسخ»، حالت تاریک و نمایش کد یکتا در پروفایل؛
- همه زبانه‌های پنل مدیریت با یک مدیر کل ساختگی.

```bash
sudo -u postgres createdb -O tebyad tebyad_smoke   # یک بار؛ با افزونه‌های vector و pg_trgm
cd apps/api && DATABASE_URL=postgres://tebyad:tebyad@localhost:5432/tebyad_smoke pnpm db:migrate && pnpm db:seed && cd ../..
pnpm build:shared && pnpm --filter api build && pnpm --filter web build
SMOKE_DATABASE_URL=postgres://tebyad:tebyad@localhost:5432/tebyad_smoke node scripts/web-smoke.mjs
```

پورت API باید 4000 باشد (یا وب را با `API_ORIGIN` دیگری بسازید)، چون rewrite در زمان build ثابت می‌شود. Playwright از نصب
محیط استفاده می‌شود و وابستگی تازه‌ای به پروژه اضافه نشده است؛ افزودن آن به CI یک تصمیم جداست (ADR لازم دارد).
