# دوره‌ها، ویدیو و گواهی

نسخه سند: `v1.1` · کد: `0.3.0` · تصمیم‌ها: `DEC-040`..`DEC-044` · کد: `apps/api/src/modules/courses`

## ۱. ساختار

دوره ← فصل ← ویدیو؛ آزمونک یا داخل ویدیو (`video_id` + `at_second`) یا پایان فصل (`chapter_id`). دسترسی = اشتراک فعال
**یا** ثبت‌نام در دوره (`course_enrollments`، برای فروش تکی یا اعطای دستی).

## ۲. آپلود و تبدیل

1. `POST /api/admin/courses/videos` (multipart: `file`، `chapterId`، `title`) — فایل مستقیماً روی دیسک موقت نوشته می‌شود
   (تا ۸ گیگ، Nginx بدون بافر) و به `storage` منتقل می‌شود؛ وضعیت `uploaded`.
2. کار `video-transcode` در worker: `ffprobe` (مدت و وجود صدا) ← `ffmpeg` با یک خروجی برای هر ارتفاع در `VIDEO_RENDITIONS`
   (پیش‌فرض ۷۲۰ و ۳۶۰)، H.264/AAC، قطعه‌های ۶ ثانیه‌ای، `master.m3u8`، **رمزگذاری AES-128** با کلید تصادفی هر ویدیو.
3. خروجی در `videos/<id>/hls/` و کلید در `videos/<id>/enc.key` (بیرون از پوشه HLS)؛ وضعیت `ready` و `duration_seconds`.

خطا ← `failed` و لاگ؛ تبدیل دوباره با `POST /admin/courses/videos/:id/transcode`.

**تصویر و ویرایش:** `POST /admin/courses/videos/:id/poster`؛ `PATCH|DELETE /admin/courses/videos/:id` و `…/chapters/:id`. ویدیویی که کاربری
دیده یا آزمونک دارد حذف نمی‌شود (`409 VIDEO_IN_USE`)؛ فصل فقط وقتی خالی است. **پوشه ویدیو در پنل:** عدد اول نام فایل ترتیب است و تصویر
هم‌شماره، تصویر همان ویدیو می‌شود (`planVideoFolder`)؛ عنوان‌های موجود در فصل رد می‌شوند تا بارگذاری قطع‌شده ادامه یابد.

## ۳. پخش

`POST /api/videos/:id/playback` ← `{ url, expiresAt, watermark, resumeAtSeconds }`. نشانی به شکل
`/api/media/hls/<videoId>/<exp>.<userId>.<sig>/master.m3u8` است (`sig` = MD5 base64url بیست‌ودو نویسه از
`"<exp><videoId><userId> <HLS_LINK_SECRET>"`، دقیقاً قالب `secure_link_md5` Nginx؛ `courses/hls-link.ts`)؛ چون توکن در مسیر است، نشانی‌های نسبی قطعه‌ها و کلید
داخل playlist خودبه‌خود همان توکن را دارند. در Docker، **Nginx** خودش امضا و انقضا را بررسی می‌کند و playlist و قطعه‌ها را مستقیم از حجم `storage` می‌دهد
(`infra/nginx/templates/default.conf.template`)؛ فقط `enc.key` به API می‌رود. بدون Nginx (توسعه محلی) همان API با همان امضا
نام‌فایل‌های مجاز (`master.m3u8`، `vN.m3u8`، `vN_NNNN.ts`، `enc.key`) را می‌دهد. `HLS_LINK_SECRET` باید در API و Nginx یکی
باشد (هر دو از `.env`). پخش‌کننده وب: Safari بومی، بقیه hls.js؛ واترمارک شماره موبایل هر ۷ ثانیه جابه‌جا می‌شود.

## ۴. پیشرفت (ضدتقلب)

مرورگر هر ۱۵ ثانیه `{ positionSeconds, secondsWatched }` می‌فرستد که `secondsWatched` فقط پخش عادی است (پرش حساب نمی‌شود).
سرور افزایش را به زمان واقعی گذشته از گزارش قبلی + ۵ ثانیه محدود می‌کند. ویدیو «کامل» است وقتی
`watched ≥ duration × VIDEO_COMPLETE_RATIO` (پیش‌فرض ۰٫۹۵؛ تعریف دقیق «تماشای کامل» پرسش باز است).

## ۵. آزمونک و گواهی

- آزمونک‌ها با گزینه صحیح سمت سرور نمره می‌گیرند؛ نتیجه مانع تماشا نیست؛ تکرار آزاد.
- گواهی (`DEC-042`): `evaluateCertificate` در `packages/shared` — امتیاز کل آزمونک‌ها **بیش از** آستانه دوره (پیش‌فرض ۵۰٪) و همه
  ویدیوهای آماده کامل. آزمونک تکراری: `CERTIFICATE_ATTEMPT_POLICY` = `best` (پیش‌فرض) یا `last` (`Q-010`).
- صدور یک‌بار برای هر کاربر و دوره، شماره `TB-YYYY-XXXXXXXXXX`، PDF افقی فارسی با Gotenberg (اگر تنظیم باشد)،
  استعلام عمومی `GET /api/certificates/verify/:serial`. قالب گرافیکی PDF موقت است تا طرح مالک برسد.

## ۶. بهبودهای بعدی

نمایش خودکار آزمونک در ثانیه مشخص داخل پخش‌کننده؛
آپلود قابل‌ادامه (tus) برای اینترنت ضعیف.
