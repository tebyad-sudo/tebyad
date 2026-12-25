# کاتالوگ محصولات: دوره، کانال، پادکست، کتاب، فلش‌کارت

نسخه سند: `v1.0` · کد: `0.5.0` · تصمیم‌ها: `DEC-066`، `DEC-067`، `DEC-068` · طراحی: [ADR-0015](../adr/0015-unified-catalog-entitlements.md)
· کد: `apps/api/src/modules/catalog`، `apps/web/src/app/library`، `apps/web/src/app/admin/catalog`

## ۱. مدل داده

| جدول | نقش |
|---|---|
| `products` | فیلدهای مشترک: `kind`، `slug`، عنوان، خلاصه، توضیح (HTML پاک‌سازی‌شده)، جلد، گالری، `access_mode`، `price_rial`، `sale_price_rial` با `sale_starts_at`/`sale_ends_at`، `access_days`، انتشار، ترتیب، `deleted_at` |
| `courses` | دوره و کانال تب‌تیوب (`kind = course | channel`): حد نصاب گواهی؛ فصل/ویدیو/آزمونک مثل قبل |
| `flashcard_decks` | بسته فلش‌کارت (ساخت با ورود Anki) |
| `podcasts` + `podcast_episodes` | میزبان؛ قسمت‌ها با `audio_key` یا `audio_url`، `is_free_preview`، `published_at`، حذف نرم |
| `books` | نویسنده، ناشر، صفحه، `file_key` یا `file_url`، `preview_key` (نمونه صفحات) |
| `product_entitlements` | مالکیت: کاربر، محصول، منبع (`purchase`، `wallet_purchase`، `admin_grant`، `legacy_import`)، `ends_at` (`null` = دائمی) |

قیدهای دیتابیس: قیمت نامنفی، قیمت تخفیفی کمتر از قیمت اصلی، پایان تخفیف بعد از شروع، `access_days > 0`، حالت فروشی بدون قیمت
ممنوع، فایل آپلودی و لینک هم‌زمان ممنوع.

## ۲. قاعده دسترسی (`AccessService.productAccess`)

| حالت | چه کسی باز می‌کند |
|---|---|
| `free` | هر کاربر واردشده |
| `subscription` | اشتراک فعال، یا مالک |
| `purchase` | فقط مالک |
| `subscription_or_purchase` | اشتراک فعال یا مالک |

مالکیت معتبر (`ends_at` خالی یا در آینده) همیشه باز می‌کند. قسمت «نمونه رایگان» پادکست و دوره و نمونه صفحات کتاب برای همه
کاربران واردشده باز است. محصول حذف‌شده برای دیگران `404` است ولی مالک همچنان آن را می‌بیند و پخش می‌کند.

## ۳. قیمت و خرید

- قیمت قابل پرداخت = قیمت تخفیفی اگر الان داخل بازه تخفیف باشیم، وگرنه قیمت اصلی (`pricing.ts#effectivePriceRial`).
- `POST /api/payments/checkout` با `{ "purpose": "product", "productId", "discountCode?", "useWallet?" }`. مبلغ در همان لحظه
  در پرداخت ثبت می‌شود؛ پایان تخفیف وسط پرداخت مبلغ را عوض نمی‌کند.
- خطاها: `404 PRODUCT_NOT_FOUND` (منتشرنشده یا حذف‌شده)، `409 NOT_FOR_SALE` (رایگان یا فقط‌اشتراکی)، `409 ALREADY_OWNED`
  (مالک دائمی). مالک زمان‌دار می‌تواند تمدید کند: پایان جدید = پایان فعلی (اگر هنوز نگذشته) + `access_days`.
- پس از پرداخت: سند دفتر `course_purchase` (حساب `course_revenue`) با کلید `payment:<id>` و upsert در `product_entitlements`
  زیر قفل ردیف؛ بازگشت دوباره از درگاه دسترسی را دوبار نمی‌دهد.

## ۴. کد تخفیف (`DEC-068`)

درصدی یا مبلغ ثابت، بازه زمانی، سقف کل و سقف هر کاربر، فعال/غیرفعال، و **دامنه**: `all`، `subscription`، یا `product` با
`productId`. کد نامتناسب: `400 DISCOUNT_NOT_APPLICABLE`. کدهای سامانه قبلی غیرفعال وارد می‌شوند و در پنل مالی فعال می‌شوند.

## ۵. API کاربر

| مسیر | توضیح |
|---|---|
| `GET /api/catalog/:kind?cursor&limit` | عمومی، صفحه‌بندی با cursor، کش ۳۰ ثانیه درون‌برنامه و `Cache-Control: public, max-age=30` |
| `GET /api/catalog/item/:slug` | جزئیات + `access {canUse, reason, endsAt}`؛ پادکست: `podcast.episodes[].audio` فقط اگر مجاز؛ کتاب: `book.file` فقط اگر مجاز |
| `GET /api/catalog/mine` | محصولات کاربر با تاریخ پایان |
| `GET /api/media/products/:id/:file` | فایل محافظت‌شده پس از بررسی دسترسی؛ پشتیبانی Range (جلو/عقب بردن صدا)؛ `Cache-Control: private` |
| `GET /api/media/products/:id/link[?episode=]` | `302` به لینک بیرونی فقط پس از بررسی دسترسی |
| `GET /api/media/products/:id/public/:file` | جلد و گالری، عمومی، کش دائمی (نام = hash محتوا) |

دوره و کانال پس از دسترسی در `/courses/:slug` (پخش HLS) و فلش‌کارت در `/flashcards` باز می‌شوند.

## ۶. پنل ادمین (`/api/admin/catalog/products`، نقش `content_admin` یا `finance_admin`)

`GET/POST /`، `GET/PUT/DELETE /:id` (حذف نرم)، `POST /:id/restore`، `POST /:id/cover` و `/:id/gallery` (تصویر ≤ ۵MB)،
`PUT /:id/gallery` (ترتیب/حذف)، `PUT /:id/book-file` (PDF/EPUB ≤ ۲۰۰MB یا `{fileUrl}` https)، `PUT /:id/book-preview`،
`POST/PUT/DELETE /:id/episodes[/:episodeId]` (صدا ≤ ۳۰۰MB یا `audioUrl`)، `POST /:id/grants` (`{userId, days|null}`)،
`DELETE /:id/grants/:userId` (فقط دسترسی دستی؛ خرید هرگز پس گرفته نمی‌شود). همه تغییرات در `audit_logs`.

در وب: پنل مدیریت ← «محصولات» (برگه برای هر نوع، جستجو، حذف‌شده‌ها، ویرایشگر قیمت به تومان و تاریخ تخفیف به وقت محلی).
فصل و ویدیوی دوره‌ها همچنان در «محتوا» ← «دوره‌ها».

## ۷. داده نمونه (`DEC-067`)

`pnpm db:seed` برای هر نوع دو محصول «(نمونه)» می‌سازد: یکی رایگان و یکی فروشی (۳۰۰ هزار تومان، تخفیف ۲۰۰ هزار تا ۷ روز،
دسترسی ۳۶۵ روزه). پادکست‌ها سه قسمت ۲ ثانیه‌ای بی‌صدا دارند؛ کتاب‌ها لینک `https://example.com/sample.pdf`. پیش از انتشار
عمومی باید با محتوای واقعی جایگزین یا حذف (نرم) شوند.

## ۸. افزودن نوع جدید

مقدار جدید در enum `product_kind` (مایگریشن جدید)، یک جدول با `id` ارجاع به `products.id`، یک `case` در
`AdminCatalogService.create/get` و `CatalogService.get`، و برگه در `apps/web/src/lib/catalog.ts#LIBRARY_TABS`.
