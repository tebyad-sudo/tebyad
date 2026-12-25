# اسناد پروژه طبیاد

وضعیت پروژه: **کد نسخه `0.3.0`** — همه بخش‌های نسخه اول؛ فقط آداپترهای منتظر انتخاب و داده مالک مانده‌اند؛ منتظر بازبینی مالک (PR #3). تغییرات: [`../CHANGELOG.md`](../CHANGELOG.md).

| سند | محتوا |
|---|---|
| [`analysis/01-product-scope.md`](analysis/01-product-scope.md) | هدف، دامنه نسخه اول، خارج از دامنه، تعهدهای غیرمطلق |
| [`analysis/02-decision-log.md`](analysis/02-decision-log.md) | دفتر تصمیم‌های کسب‌وکار (`DEC-###`) — مرجع اصلی |
| [`analysis/03-architecture.md`](analysis/03-architecture.md) | معماری و فناوری‌های توافق‌شده، تعهدهای کیفی، یافته‌های فنی لازم‌الرعایه |
| [`analysis/04-open-questions.md`](analysis/04-open-questions.md) | پرسش‌های باز (`Q-###`) |
| [`engineering/HANDOFF.md`](engineering/HANDOFF.md) | **نقطه شروع توسعه‌دهنده جدید** (Antigravity) |
| [`engineering/README.md`](engineering/README.md) | فهرست اسناد مهندسی، ساختار کد، نقشه تصمیم‌ها به کد |
| [`engineering/architecture.md`](engineering/architecture.md) | معماری پیاده‌شده و ظرفیت |
| [`engineering/security.md`](engineering/security.md) | امنیت و ماتریس نقش‌ها |
| [`engineering/operations.md`](engineering/operations.md) | راه‌اندازی، آزمون، عملیات |
| [`engineering/api-reference.md`](engineering/api-reference.md) | مرجع کامل API |
| [`adr/README.md`](adr/README.md) | تصمیم‌های فنی (ADR) |
| [`reports/REPORT-base-v0.3.md`](reports/REPORT-base-v0.3.md) | گزارش تحویل نسخه فعلی: آزمون‌ها، پیش‌فرض‌ها، مانده‌ها، ریسک‌ها |
| [`reports/REPORT-base-v0.2.md`](reports/REPORT-base-v0.2.md) | گزارش تحویل نسخه 0.2 (سابقه) |
| [`engineering/legacy-import.md`](engineering/legacy-import.md) | طرح انتقال کاربران نسخه قبل |
| [`tasks/README.md`](tasks/README.md) | فهرست دستورکارهای بعدی برای Antigravity |
| [`tebyad-analysis-handoff-fa.md`](tebyad-analysis-handoff-fa.md) | سند انتقال پیشین (سابقه؛ جمع‌بندی آن با `analysis/` جایگزین شده است) |

## قواعد پایه

- مرجع تصمیم‌ها فقط `DEC-###` است؛ شناسه‌های `D-xx` قدیمی فقط سابقه‌اند.
- هیچ رمز، توکن، کلید، `.env` واقعی یا داده کاربران در مخزن قرار نمی‌گیرد.
- ادغام به `main` فقط با اجازه صریح مالک محصول.
- ترتیب کار: تحلیل ← نیازمندی با معیار پذیرش ← دستورکار ← کد ← آزمون ← بازبینی ← پذیرش مالک.
