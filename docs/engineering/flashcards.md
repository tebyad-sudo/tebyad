# فلش‌کارت و مرور آفلاین

نسخه سند: `v1.0` · کد: `0.2.0` · تصمیم: `DEC-035` · کد: `apps/api/src/modules/flashcards`، `apps/web/src/lib/review-outbox.ts`

## ۱. ورود از Anki

`POST /api/admin/flashcards/import` (multipart: `file` با پسوند `.apkg`، اختیاری `deckId` برای به‌روزرسانی، `title`).

- فایل zip است؛ `collection.anki21` یا `collection.anki2` با sql.js (SQLite در WebAssembly، بدون نیاز به برنامه بیرونی) خوانده می‌شود.
- **قالب جدید Anki (`collection.anki21b`، فشرده با zstd) پشتیبانی نمی‌شود**؛ پیام راهنما می‌گوید هنگام Export گزینه
  «Support older Anki versions» را بزنید.
- نگاشت: یادداشت معمولی ← رو = فیلد اول، پشت = بقیه فیلدهای غیرخالی؛ cloze ← رو با `[...]` (یا راهنما)، پشت با پاسخ
  برجسته. `[sound:x]` ← `<audio>`.
- رسانه: فقط jpg/png/gif/webp/mp3/ogg/m4a/wav (SVG رد می‌شود)، نام فایل = hash محتوا، سرو فقط برای کاربر واردشده.
- محدودیت‌ها: ۲۰۰ مگ فایل، ۶۰۰ مگ حجم بازشده، ۵۰٬۰۰۰ یادداشت.
- به‌روزرسانی: کارت‌ها با GUID یادداشت Anki تطبیق داده می‌شوند (سابقه مرور حفظ می‌شود)؛ کارت‌هایی که دیگر در بسته نیستند حذف می‌شوند.
- دسته جدید منتشرنشده است تا ادمین بررسی و منتشر کند.

## ۲. مرور

`GET /flashcards/decks/:id/study?limit=&newLimit=` ← کارت‌های سررسید (قدیمی‌ترین اول) + کارت‌های جدید. دکمه‌ها: دوباره=۱،
سخت=۳، خوب=۴، آسان=۵ روی مقیاس SM-2 (۰ تا ۵) در `packages/shared/src/sm2.ts`.

## ۳. همگام‌سازی آفلاین

```
مرورگر: enqueueReview(cardId, grade)  → localStorage [{clientReviewId: uuid, cardId, grade, reviewedAt}]
        flushReviews() هر مرور و رویداد online → POST /flashcards/reviews (حداکثر ۵۰۰ در هر درخواست)
سرور:   INSERT … ON CONFLICT (user_id, client_review_id) DO NOTHING
        برای هر کارت لمس‌شده: همه لاگ‌ها به ترتیب reviewed_at ← بازپخش SM-2 ← upsert وضعیت
```

نتیجه: ارسال تکراری بی‌اثر است و دو دستگاهی که آفلاین مرور کرده‌اند به یک وضعیت می‌رسند. زمان آینده بیش از ۵ دقیقه به
«اکنون» محدود می‌شود. `GET /flashcards/states?since=` تغییرات دستگاه‌های دیگر را می‌دهد و
`GET /flashcards/decks/:id/cards?after=` کل دسته را صفحه‌به‌صفحه برای ذخیره آفلاین.

## ۴. باقی‌مانده

ذخیره کامل دسته‌ها و رسانه در IndexedDB با Service Worker (همراه `TASK-003`) تا شروع مرور هم بدون اینترنت ممکن باشد؛ فعلاً
فقط ثبت مرورها آفلاین‌پذیر است. پشتیبانی از قالب zstd اگر نمونه واقعی مالک آن را لازم کند (`Q-021`).
