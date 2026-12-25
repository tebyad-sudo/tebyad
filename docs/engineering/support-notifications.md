# پشتیبانی و اعلان‌ها

نسخه سند: `v1.2` · کد: `0.6.0` · کد: `apps/api/src/modules/support`، `notifications`، `maintenance`

## تیکت

- کاربر: `POST /support/tickets` `{subject, category, body}`، فهرست، گفتگو، پاسخ، بستن. حداکثر ۵ تیکت باز هم‌زمان.
- پشتیبان (`support_agent`): صف بر اساس وضعیت (قدیمی‌ترین اول)، پاسخ، تغییر وضعیت/مسئول (در `audit_logs`).
- وضعیت‌ها: `waiting_staff` ← پاسخ پشتیبان ← `waiting_user` ← پاسخ کاربر ← `waiting_staff` … ← `closed`.
- متن‌ها فقط متن ساده‌اند (HTML حذف می‌شود).
- **هشدار آنی به پشتیبان (`DEC-078`):** هر تیکت جدید برای همه `support_agent`های فعال (حداکثر ۲۰) اعلان درون‌برنامه و، اگر
  `supportNewTicketSms` در پنل روشن باشد (پیش‌فرض روشن)، پیامک می‌فرستد. `NotificationsService.alertStaff(roles, template,
  payload{key})` با `key` تکرار را در ۲۴ ساعت جلوگیری می‌کند.

## اعلان

`NotificationsService.notify(userId, template, payload, channels)` — هر کانال یک ردیف `notifications`:

| کانال | تحویل |
|---|---|
| `in_app` | فوری؛ `GET /me/notifications`، `POST /me/notifications/:id/read` |
| `sms` | صف `notification-send` ← `SmsSender.sendText` با جابه‌جایی خودکار بین ارائه‌دهنده‌ها |
| `web_push` | صف ← `PushSender` ← `VapidPushSender` (کتابخانه `web-push`)؛ بدون کلید VAPID غیرفعال. جزئیات: [`offline-pwa.md`](offline-pwa.md) |

متن پیام‌ها فقط از قالب‌های ثابت سرور (`TEMPLATES`) ساخته می‌شود تا محتوای دلخواه وارد پیامک نشود. قالب‌های فعلی:
`ticket_reply`، `subscription_expiring`، `payment_paid`، `renewal_offer`، `winback_offer`، `support_new_ticket`،
`payment_activation_failed`.

یادآوری پایان اشتراک و کدهای تمدید/بازگشت: جدول قیف تمدید در [`payments.md`](payments.md) (`DEC-076`).

## پاک‌سازی

شبانه: OTPهای قدیمی‌تر از ۲ روز، بلیت‌های ورود منقضی، نشست‌های بسته/منقضی قدیمی‌تر از ۹۰ روز. لاگ ممیزی، پرداخت و دفتر
مالی هرگز حذف نمی‌شوند.
