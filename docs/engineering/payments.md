# پرداخت، اشتراک و کیف پول

نسخه سند: `v1.0` · کد: `0.2.0` · تصمیم‌ها: `DEC-050`..`DEC-055` · کد: `apps/api/src/modules/payments`، `wallet`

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

`GET|POST /api/payments/callback` (عمومی). مراحل: یافتن پرداخت با `authority` ← `SELECT … FOR UPDATE` ← اگر قبلاً
`paid`/`failed` بوده، کاری نمی‌کند ← `gateway.verify()` سرور-به-سرور ← موفق: سند دفتر
(`DR gateway_clearing / CR subscription_revenue` یا `CR user_wallet` برای شارژ) با کلید `payment:<id>`، ثبت دوره ←
ریدایرکت ۳۰۳ به `/payments/result?id=…`.

پرداختی که در مهلت (`PAYMENT_PENDING_TTL_MINUTES`) تأیید نشود `cancelled` می‌شود و مصرف کد تخفیفش آزاد می‌شود؛ اگر کاربر
بعداً از درگاه برگردد و پول واقعاً رسیده باشد، باز هم تأیید و اعمال می‌شود (پول کاربر گم نمی‌شود).

## ۴. کد تخفیف

درصدی (گرد به پایین) یا مبلغ ثابت (حداکثر تا قیمت)، بازه زمانی، سقف کل، سقف هر کاربر، فعال/غیرفعال. شمارش مصرف با قفل
ردیف کد انجام می‌شود تا دو خرید هم‌زمان از سقف عبور نکنند. پرداخت‌های `pending` هم مصرف حساب می‌شوند تا منقضی شوند.

## ۵. کیف پول

موجودی = منفی مجموع سندهای حساب `user_wallet` کاربر. شارژ فقط از درگاه، هدیه تکمیل پروفایل (یک‌بار، با کلید
`profile_gift:<userId>`، مبلغ `PROFILE_GIFT_RIAL`)، خرید اشتراک. برداشت نقدی غیرفعال (`DEC-052`). بازگشت وجه ندارد (`DEC-051`).

## ۶. تطبیق روزانه (`DEC-053`)

`ReconcileService.run()` (۰۰:۳۰ UTC و دکمه پنل): مجموع کل دفتر = ۰، پرداخت موفق بدون سند، سند برای پرداخت ناموفق،
کیف پول منفی، کد تخفیف بیش از سقف، جمع روزانه هر درگاه برای مقایسه با گزارش تسویه بانک. نتیجه در `audit_logs`.

## ۷. افزودن درگاه واقعی

یک کلاس `extends PaymentGateway` با `request()` و `verify()` بنویسید، در `gateway.ts#gatewayProvider` و enum
`PAYMENT_GATEWAY` ثبت کنید. اگر درگاه نام پارامتر دیگری برای authority دارد، در `handleCallback` اضافه شود. آزمون e2e با
mock HTTP درگاه.

## ۸. پرسش‌های باز

پرداخت ترکیبی کیف پول + درگاه؛ رفتار با پرداخت دوبار کسرشده (`Q-013`)؛ مبلغ هدیه پروفایل و کدهای تمدید (`Q-014`)؛ فروش
تکی دوره (`Q-016`، ستون‌ها آماده‌اند)؛ انتخاب درگاه (`Q-031`).
