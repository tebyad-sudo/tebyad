# پرداخت، اشتراک و کیف پول

نسخه سند: `v1.1` · کد: `0.5.0` · تصمیم‌ها: `DEC-050`..`DEC-055`، `DEC-063`، `DEC-066`، `DEC-068`، `DEC-070` · کد: `apps/api/src/modules/payments`، `wallet`

## ۱. مدل داده

- `subscription_plans` + `plan_prices` (تاریخچه قیمت؛ تغییر قیمت = ردیف جدید، ردیف قبلی `valid_to` می‌گیرد).
- `subscription_periods`: هر خرید/آزمایشی/اعطا یک ردیف. دسترسی فعال = ردیفی که الان بین شروع و پایان است؛ `endsAt`
  نمایش‌داده‌شده پایان زنجیره پیوسته است.
- `payments`: یک ردیف برای هر تلاش خرید، با `amount_rial` (قیمت فهرست)، `discount_rial`، `gateway`
  (`fake`/نام درگاه/`wallet`/`none`)، `idempotency_key`، `utm_touch_id`.
- `discount_codes` + `discount_redemptions` (هر مصرف یک ردیف).
- دفتر مالی دوطرفه `ledger_*` ([ADR-0003](../adr/0003-double-entry-ledger.md)).

## ۲. خرید

```
POST /api/payments/checkout   Idempotency-Key: <uuid>
{ "purpose": "subscription", "planId": "…", "discountCode": "OFF20", "useWallet": false }
{ "purpose": "product", "productId": "…", "discountCode": "BOOK50", "useWallet": false }
{ "purpose": "wallet_topup", "amountRial": "1000000" }
→ { paymentId, status, redirectUrl, amountRial, discountRial, payableRial }
```

| حالت | نتیجه |
|---|---|
| مبلغ قابل پرداخت صفر (تخفیف ۱۰۰٪) | `paid` فوری، `gateway=none` |
| `useWallet` و موجودی کافی | برداشت از کیف پول زیر قفل، `paid` فوری، دوره با منبع `wallet_purchase` |
| `useWallet` و موجودی ناکافی | `402 WALLET_INSUFFICIENT` (پرداخت ترکیبی کیف پول + درگاه پشتیبانی نمی‌شود — پرسش باز) |
| در غیر این صورت | `pending` و `redirectUrl` درگاه |
| همان `Idempotency-Key` دوباره | همان پرداخت قبلی برمی‌گردد (دوبار کلیک = یک خرید) |

## ۳. بازگشت از درگاه

`GET|POST /api/payments/callback` (عمومی). مراحل: یافتن پرداخت با `authority` ← اگر قبلاً `paid` بوده، کاری نمی‌کند ←
`gateway.verify()` سرور-به-سرور (بیرون از تراکنش) ← `SELECT … FOR UPDATE` و بررسی دوباره وضعیت ← موفق: سند دفتر
(`DR gateway_clearing / CR subscription_revenue` یا `CR user_wallet` برای شارژ) با کلید `payment:<id>`، ثبت دوره ←
ریدایرکت ۳۰۳ به `/payments/result?id=…`.

کار زمان‌بندی‌شده `expirePending` هر پرداخت باز قدیمی‌تر از ۵ دقیقه را از درگاه می‌پرسد، پس خرید کاربری که به سایت برنگشته هم فعال
می‌شود. «پرداخت نشده» پس از مهلت (`PAYMENT_PENDING_TTL_MINUTES`) `cancelled` می‌شود. پاسخ نامعلوم (timeout، خطای موقت) پرداخت را
باز نگه می‌دارد؛ پس از ۲۴ ساعت بی‌پاسخ `cancelled` و هشدار `payment_unanswered` به مالی. لغو، مصرف کد تخفیف را آزاد می‌کند؛ اگر کاربر
بعداً از درگاه برگردد و پول واقعاً رسیده باشد، باز هم تأیید و اعمال می‌شود (پول کاربر گم نمی‌شود).

خرید تکی محصول (دوره، کانال، پادکست، کتاب، فلش‌کارت): قیمت تخفیف زمان‌دار در لحظه checkout ثابت می‌شود؛ پس از پرداخت
`product_entitlements` با مدت `access_days` (یا دائمی) ثبت یا تمدید می‌شود. جزئیات: [`catalog.md`](catalog.md).

## ۴. کد تخفیف

درصدی (گرد به پایین) یا مبلغ ثابت (حداکثر تا قیمت)، بازه زمانی، سقف کل، سقف هر کاربر، فعال/غیرفعال، و دامنه
(`all`، `subscription`، `product` با `productId`؛ نامتناسب = `400 DISCOUNT_NOT_APPLICABLE`). شمارش مصرف با قفل
ردیف کد انجام می‌شود تا دو خرید هم‌زمان از سقف عبور نکنند. پرداخت‌های `pending` هم مصرف حساب می‌شوند تا منقضی شوند؛ ولی
تلاش تازه خود کاربر با همان کد، خرید نیمه‌کاره قبلی‌اش را لغو می‌کند. اگر آن خرید لغوشده بعداً پرداخت شود و کد مصرف شده باشد، مبلغ به کیف پول می‌رود.

### کد شخصی و قیف تمدید (`DEC-076`، PAY-02)

`discount_codes.user_id` کد را به یک کاربر می‌بندد (برای بقیه `400 DISCOUNT_INVALID`) و `origin` منبع را نشان می‌دهد
(`admin`، `renewal`، `winback`). فهرست پنل فقط کدهای `admin` را نشان می‌دهد؛ نتیجه قیف در `GET /admin/renewal-funnel?days=30`
(فقط شمار صادرشده و استفاده‌شده).

| مرحله | زمان (پیش‌فرض) | چه کسی | کار | کد |
|---|---|---|---|---|
| یادآوری | `renewalReminderDays` = ۵ روز قبل از پایان | هر دسترسی، آزمایشی هم | پیامک + درون‌برنامه + پوش، یک‌بار در همان بازه | `NotificationsService.remindExpiring` (روزانه) |
| کد تمدید | `renewalDiscountDaysBefore` = ۳ روز قبل | فقط اشتراک پرداختی | کد شخصی `RN…` با `renewalDiscountPercent` = ۲۰٪ | `RenewalFunnelService` (هر ساعت) |
| کد بازگشت | `winbackDaysAfter` = ۳ روز بعد (تا ۷ روز پس از آن) | هر کسی که برنگشته | کد شخصی `WB…` با `winbackDiscountPercent` = ۵۰٪ | همان |
| فرجه | `expiryGraceHours` = ۳ ساعت | کاربری که ۳۰ دقیقه پیش از پایان در اپ بوده (`subscription_periods.in_use_at_end`) | دسترسی تا پایان + فرجه باز می‌ماند؛ `access.grace = true` | `UsersService.currentAccess` |

کدها یک‌بارمصرف، فقط اشتراک، با اعتبار `renewalCodeValidDays` = ۷ روزند و بدون حروف شبیه‌به‌هم (۰/O، ۱/I). هر مرحله پیش از
ساخت کد قبلی خودش را می‌جوید، پس اجرای دوباره کد تکراری نمی‌سازد. درصد ۰ یا روز ۰ آن مرحله را خاموش می‌کند. همه مقادیر در پنل
«تنظیمات» قابل تغییرند. فرجه دوره تازه‌ای نمی‌سازد؛ از پایان دوره و `in_use_at_end` حساب می‌شود و دوبار داده نمی‌شود.

### هشدار «پرداخت موفق، فعال‌سازی ناموفق» (`DEC-078`)

اگر درگاه پرداخت را تأیید کند ولی تراکنش ما (سند دفتر یا اعطای اشتراک) خطا بدهد، پرداخت `pending` می‌ماند تا تطبیق دوباره
امتحان کند و همان لحظه به `finance_admin` و `support_agent` پیامک و اعلان درون‌برنامه می‌رود (`payment_activation_failed`،
یک‌بار در روز برای هر پرداخت).

## ۵. کیف پول

موجودی = منفی مجموع سندهای حساب `user_wallet` کاربر. شارژ فقط از درگاه (حداقل و حداکثر از تنظیمات پنل؛ پیش‌فرض بدون سقف)، هدیه تکمیل پروفایل (یک‌بار، با کلید
`profile_gift:<userId>`، مبلغ از تنظیمات پنل، پیش‌فرض ۰)؛ خرج برای اشتراک و محصول. برداشت نقدی غیرفعال (`DEC-052`). بازگشت وجه ندارد (`DEC-051`).

## ۶. تطبیق روزانه (`DEC-053`)

`ReconcileService.run()` (۰۰:۳۰ UTC و دکمه پنل): مجموع کل دفتر = ۰، پرداخت موفق بدون سند، سند برای پرداخت ناموفق،
کیف پول منفی، کد تخفیف بیش از سقف، جمع روزانه هر درگاه برای مقایسه با گزارش تسویه بانک. نتیجه در `audit_logs`.

## ۷. درگاه زرین‌پال و افزودن درگاه دیگر

زرین‌پال آماده است (`payments/zarinpal.ts`، API نسخه ۴): `PAYMENT_GATEWAY=zarinpal`، `ZARINPAL_MERCHANT_ID` (فقط در `.env`
سرور)، `ZARINPAL_SANDBOX=true` برای آزمایش. درخواست `pg/v4/payment/request.json` ← هدایت به `pg/StartPay/<authority>` ←
بازگشت با `Authority` و `Status=OK|NOK` ← تأیید `pg/v4/payment/verify.json` با همان مبلغ. کد ۱۰۰ و ۱۰۱ موفق‌اند (۱۰۱ = قبلاً
تأیید شده و دوباره اعطا نمی‌شود). خطا یا timeout تأیید پرداخت را `pending` نگه می‌دارد تا بازگشت بعدی یا تطبیق.
آزمون: `test/zarinpal.e2e-spec.ts` با سرور جعلی. پیش از راه‌اندازی یک خرید واقعی کوچک در sandbox و سپس با کلید اصلی.

درگاه دیگر: یک کلاس `extends PaymentGateway` با `request()`، `verify()` و `inquire()` بنویسید (`final: false` = پاسخ نامعلوم، دوباره پرسیده شود)، در `gateway-provider.ts` و enum
`PAYMENT_GATEWAY` ثبت کنید. اگر درگاه نام پارامتر دیگری برای authority دارد، در `handleCallback` اضافه شود. آزمون e2e با
mock HTTP درگاه.

## ۸. پرسش‌های باز

پرداخت ترکیبی کیف پول + درگاه؛ رفتار با پرداخت دوبار کسرشده (`Q-013`)؛ کدهای تمدید (✅ `DEC-076`)؛ فروش
تکی (✅ نسخه 0.5)؛ درگاه (✅ زرین‌پال، منتظر کلید).
