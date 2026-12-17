# اسناد پروژه طبیاد

وضعیت پروژه: **پایه کد (اسکلت) پیاده‌سازی شده است**؛ تحلیل همچنان در انتظار تأیید نهایی مالک محصول است.

| سند | محتوا |
|---|---|
| [`analysis/01-product-scope.md`](analysis/01-product-scope.md) | هدف، دامنه نسخه اول، خارج از دامنه، تعهدهای غیرمطلق |
| [`analysis/02-decision-log.md`](analysis/02-decision-log.md) | دفتر تصمیم‌های کسب‌وکار (`DEC-###`) — مرجع اصلی |
| [`analysis/03-architecture.md`](analysis/03-architecture.md) | معماری و فناوری‌های توافق‌شده، تعهدهای کیفی، یافته‌های فنی لازم‌الرعایه |
| [`analysis/04-open-questions.md`](analysis/04-open-questions.md) | پرسش‌های باز (`Q-###`) |
| [`engineering/README.md`](engineering/README.md) | ساختار کد، نقشه تصمیم‌ها به کد، راه‌اندازی محلی |
| [`engineering/legacy-import.md`](engineering/legacy-import.md) | طرح انتقال کاربران نسخه قبل |
| [`tasks/README.md`](tasks/README.md) | فهرست دستورکارهای بعدی برای Antigravity |
| [`tebyad-analysis-handoff-fa.md`](tebyad-analysis-handoff-fa.md) | سند انتقال پیشین (سابقه؛ جمع‌بندی آن با `analysis/` جایگزین شده است) |

## قواعد پایه

- مرجع تصمیم‌ها فقط `DEC-###` است؛ شناسه‌های `D-xx` قدیمی فقط سابقه‌اند.
- هیچ رمز، توکن، کلید، `.env` واقعی یا داده کاربران در مخزن قرار نمی‌گیرد.
- ادغام به `main` فقط با اجازه صریح مالک محصول.
- ترتیب کار: تحلیل ← نیازمندی با معیار پذیرش ← دستورکار ← کد ← آزمون ← بازبینی ← پذیرش مالک.
