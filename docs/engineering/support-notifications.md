# پشتیبانی و اعلان‌ها

نسخه سند: `v1.1` · کد: `0.3.0` · کد: `apps/api/src/modules/support`، `notifications`، `maintenance`

## تیکت

- کاربر: `POST /support/tickets` `{subject, category, body}`، فهرست، گفتگو، پاسخ، بستن. حداکثر ۵ تیکت باز هم‌زمان.
- پشتیبان (`support_agent`): صف بر اساس وضعیت (قدیمی‌ترین اول)، پاسخ، تغییر وضعیت/مسئول (در `audit_logs`).
- وضعیت‌ها: `waiting_staff` ← پاسخ پشتیبان ← `waiting_user` ← پاسخ کاربر ← `waiting_staff` … ← `closed`.
- متن‌ها فقط متن ساده‌اند (HTML حذف می‌شود).

## اعلان

`NotificationsService.notify(userId, template, payload, channels)` — هر کانال یک ردیف `notifications`:

| کانال | تحویل |
|---|---|
| `in_app` | فوری؛ `GET /me/notifications`، `POST /me/notifications/:id/read` |
| `sms` | صف `notification-send` ← `SmsSender.sendText` با جابه‌جایی خودکار بین ارائه‌دهنده‌ها |
| `web_push` | صف ← `PushSender` ← `VapidPushSender` (کتابخانه `web-push`)؛ بدون کلید VAPID غیرفعال. جزئیات: [`offline-pwa.md`](offline-pwa.md) |

متن پیام‌ها فقط از قالب‌های ثابت سرور (`TEMPLATES`) ساخته می‌شود تا محتوای دلخواه وارد پیامک نشود. قالب‌های فعلی:
`ticket_reply`، `subscription_expiring`، `payment_paid`.

یادآوری پایان اشتراک: روزانه، برای کسانی که ۲ تا ۳ روز به پایان دسترسی‌شان مانده و دوره بعدی ندارند، حداکثر یک بار در ۵ روز.

## پاک‌سازی

شبانه: OTPهای قدیمی‌تر از ۲ روز، بلیت‌های ورود منقضی، نشست‌های بسته/منقضی قدیمی‌تر از ۹۰ روز. لاگ ممیزی، پرداخت و دفتر
مالی هرگز حذف نمی‌شوند.
