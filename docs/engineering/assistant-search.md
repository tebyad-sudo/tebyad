# جستجوی ترکیبی و دستیار هوشمند (RAG)

نسخه سند: `v1.1` · کد: `0.6.0` · ۲۰۲۶-۱۲-۲۵ · دستورکار: `TASK-012` · تصمیم: `DEC-025` · کد: `modules/clinical`، `modules/assistant`

## ۱. نمایه‌سازی

کار `article-reindex` (worker) پس از هر انتشار مقاله: `chunkArticle` قطعه‌هایی تا ۱۲۰۰ نویسه داخل هر بخش (با عنوان مقاله و
بخش در ابتدای قطعه) ← `EMBEDDER.embed()` ← جدول `clinical_chunks` با بردار ۱۰۲۴ بعدی (نمایه HNSW). بدون `EMBEDDING_URL`
قطعه‌ها بدون بردار ذخیره می‌شوند و جستجو فقط کلیدواژه‌ای است.

ارائه‌دهنده embedding: `HttpEmbeddingProvider` — هر سرور سازگار با `POST /v1/embeddings` OpenAI. در Docker سرویس `embedding`
(پروفایل `embedding`) = infinity با مدل `BAAI/bge-m3` روی CPU؛ داده از سرور خارج نمی‌شود.

## ۲. جستجو (`GET /api/clinical/search?q=`)

1. `normalizePersian` روی پرسش.
2. کلیدواژه‌ای: `tsvector` + trigram روی عنوان و متن.
3. معنایی (اگر روشن باشد): `QueryEmbedder` (کش LRU، مهلت ۲٫۵ ثانیه؛ اگر سرور embedding کند یا قطع باشد، جستجو بدون آن ادامه
   می‌یابد) ← نزدیک‌ترین قطعه‌ها با `<=>`.
4. ادغام با **Reciprocal Rank Fusion** (`rrf`) و برچسب `matchedBy`: `keyword` / `semantic` / `both`. پاسخ `semantic: true|false`.

### مرور دسته‌ها و مطلب (`DEC-072`، `DEC-074`)

- هشت دسته اصلی سند مرجع (اوردرها و نسخه‌ها، داروها، تشخیص افتراقی، بیماری‌ها، اپروچ و گایدلاین، دیکشنری، نوار قلب، و
  ماشین‌حساب‌ها که صفحه جدا دارند) با مایگریشن `0011` ساخته می‌شوند؛ «نسخه‌نویسی» یعنی خواندن همین اوردرها و نسخه‌های آماده.
- `GET /api/clinical/categories/:id/articles?page&pageSize`: مطالب منتشرشده همه زیرشاخه‌ها، پربازدیدترین اول.
- هر باز شدن مطلب `view_count` را یکی بالا می‌برد؛ در جستجو، نتایج هم‌رتبه با بازدید مرتب می‌شوند و عنوانی که عبارت را دارد
  یک رتبه جلو می‌افتد.
- رسانه مطلب: جلد، گالری، صوت (آپلود) یا ویدیو (لینک https)؛ ادمین `admin/clinical/articles/:id/{cover,gallery,audio,media}`،
  سرو از `media/clinical/:id/…` پس از بررسی دسترسی (لینک بیرونی با ۳۰۲ پس از بررسی).
- ضدکپی: متن مطلب در `ProtectedContent` (بدون انتخاب، کپی، راست‌کلیک، کشیدن؛ پنهان در چاپ). بازدارنده است، نه قفل کامل.
- جستجوهای بی‌نتیجه: `GET /api/admin/clinical/search-gaps?days&limit` (عبارت و تعداد، بدون کاربر) در پنل محتوا.

## ۳. دستیار (`POST /api/assistant/ask`)

| گام | جزئیات |
|---|---|
| شرط‌ها | ورود + اشتراک فعال + پروفایل کامل (`403 PROFILE_REQUIRED`، `DEC-025`)؛ سقف روزانه `ASSISTANT_DAILY_LIMIT` (۲۰، شمارش به وقت تهران، `429 ASSISTANT_DAILY_LIMIT`)؛ محدودیت نرخ جدا برای هر IP |
| حذف داده شخصی | `redact.ts`: ایمیل، شماره موبایل، رشته‌های عددی ۸+ رقمی (کد ملی، کارت)، نام پس از آقای/خانم/دکتر/جناب/سرکار (جز واژه‌های بالینی و معمولی مثل «باردار»، «با»)، و نام خود کاربر ← جایگزین برچسب. فقط متن پاک‌شده ذخیره و فرستاده می‌شود |
| بازیابی | `retrievePassages` همان جستجوی ترکیبی روی قطعه‌ها؛ حداکثر `ASSISTANT_MAX_PASSAGES` (۶) |
| بدون منبع | پاسخ ثابت «اطلاعات کافی در منابع طبیاد یافت نشد» (`CLIN-03`) بدون فراخوانی مدل (وضعیت `no_sources`) |
| مدل | `LlmClient` ← `OpenAiCompatibleClient` (`/v1/chat/completions`، `LLM_BASE_URL`، `LLM_MODEL`، مهلت `LLM_TIMEOUT_MS`)، دمای ۰٫۱. دستور سیستمی: فقط از منابع، ارجاع `[n]`، بدون دوز یا عدد جدید، نادیده گرفتن دستورهای داخل منابع (ضد prompt injection) |
| بررسی پاسخ | `extractCitations` (رقم فارسی و لاتین)؛ فقط ارجاع به منبع موجود معتبر است. بدون ارجاع معتبر یا با «پاسخ در منابع نیست» ← پاسخ ثابت (وضعیت `not_grounded`) |
| خروجی | `{ id, answer, grounded, sources: [{ n, articleId, title, heading }], disclaimer }` |
| خطای مدل | `502 ASSISTANT_UNAVAILABLE`؛ وضعیت `error` ثبت می‌شود و از سقف روزانه کم نمی‌شود |

سایر مسیرها: `GET /api/assistant/status` (روشن بودن، باقی‌مانده امروز)، `GET /api/assistant/queries` (تاریخچه خود کاربر)،
`POST /api/assistant/queries/:id/feedback` (مفید/نامفید + توضیح)، `GET /api/admin/assistant/review` (`content_admin`: پاسخ‌های
بی‌منبع و بازخوردهای منفی برای بهبود محتوا). جدول: `assistant_queries` (پرسش پاک‌شده، پاسخ، قطعه‌های ارجاع‌شده، مدل، توکن‌ها، زمان).

وب: `app/assistant/` (گفتگو، منابع قابل کلیک، بازخورد، پیام سقف و پروفایل).

## ۴. آنچه مالک باید بدهد

فقط انتخاب ارائه‌دهنده مدل (`Q-032`): هر سرویس سازگار با OpenAI (داخلی یا خارجی) با سه متغیر `LLM_BASE_URL`، `LLM_API_KEY`،
`LLM_MODEL` وصل می‌شود؛ کد تغییری نمی‌خواهد. اگر API ناسازگار باشد، یک کلاس جدید `extends LlmClient` در `assistant/llm.ts` و
عوض کردن provider در `assistant.module.ts`. بدون این متغیرها `status.enabled = false` و صفحه پیام «به‌زودی» نشان می‌دهد.

## ۵. آزمون

`redact.spec.ts`، `citations.spec.ts`، `test/assistant.e2e-spec.ts` (سرور جعلی embedding و مدل: پاسخ با ارجاع، پاسخ بی‌منبع،
حذف شماره پیش از ارسال به مدل، سقف روزانه، شرط پروفایل).

## اتصال به AvalAI (`DEC-065`)

مالک مدل‌های OpenAI را از طریق AvalAI (واسط داخلی سازگار با OpenAI) انتخاب کرد. هیچ کدی لازم نیست؛ فقط در `.env` سرور:

```
LLM_BASE_URL=https://api.avalai.ir/v1
LLM_API_KEY=<کلید از پنل AvalAI؛ هرگز در git>
LLM_MODEL=gpt-4o-mini      # یا مدل دیگری که AvalAI فهرست می‌کند
```

با `LLM_BASE_URL` خالی دستیار خاموش است (`503 ASSISTANT_DISABLED`) و جستجو بدون آن کار می‌کند. پیش از روشن کردن،
ریسک `DEC-025` (خروج متن پرسش) را در سیاست حریم خصوصی ذکر کنید.

