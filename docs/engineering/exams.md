# بانک آزمون و آزمون‌ساز

نسخه سند: `v1.1` · کد: `0.6.0` · تصمیم‌ها: `DEC-030`..`DEC-034`، `DEC-075`، `DEC-078` · کد: `apps/api/src/modules/exams`، `packages/shared/src/exam-scoring.ts`

## ۱. داده

`lessons` (درس‌ها) · `exams` (کشوری/تألیفی، سال، امتیاز هر سؤال، حد قبولی) · `questions` + `question_options` (دقیقاً یک
گزینه صحیح با نمایه یکتای جزئی در دیتابیس) · `exam_attempts` (هر نوبت؛ آزمون‌ساز تنظیماتش را در `config` نگه می‌دارد) ·
`attempt_questions` (ترتیب ثابت سؤال‌های همان نوبت) · `attempt_answers` · `question_stats` (پیش‌محاسبه).

## ۲. جریان

1. `POST /exam-attempts` با `{kind:"exam", examId}` یا آزمون‌ساز `{kind:"custom", source?, lessonIds?, years?, difficulties?, count, timeLimitMinutes?}`؛ با `examsFreeToTake` (پیش‌فرض روشن) برای همه آزاد است، وگرنه اشتراک فعال لازم.
2. `GET /exam-attempts/:id` فهرست پرش (پاسخ‌داده/نمایش‌داده/درست‌بودن فقط پس از نمایش).
3. `GET /exam-attempts/:id/questions/:position` سؤال؛ گزینه صحیح و پاسخ تشریحی فقط پس از «ثبت و مشاهده» یا پایان آزمون.
   درصد پاسخ صحیح کاربران و **درصد انتخاب هر گزینه** (`optionPercents`، جدول `question_option_stats`) فقط اگر حداقل
   `EXAM_STATS_MIN_ANSWERS` پاسخ وجود داشته باشد.
   **پاسخ تشریحی** (متن، عکس، صوت، لینک ویدیو) با `examExplanationRequiresSubscription` (پیش‌فرض روشن) فقط برای مشترک فعال
   برمی‌گردد؛ برای بقیه `explanationLocked: true` و صفحه دکمه خرید اشتراک نشان می‌دهد (قلاب فریمیوم، EXAM-01). فایل‌ها از
   `GET /media/questions/:id/:file` با همان بررسی (۴۰۲ برای غیرمشترک) سرو می‌شوند.
4. `POST …/answers` `{questionId, optionId, reveal}` — پس از نمایش پاسخ، تغییر ممکن نیست (`409 ANSWER_LOCKED`) تا نمره
   واقعی بماند. `reveal:false` = فقط ثبت (قابل تغییر).
5. `POST …/progress` هر ۱۵ ثانیه (زمان هرگز عقب نمی‌رود) — ادامه روی دستگاه دیگر.
6. `POST …/submit` ← کارنامه (`scoreExam`): صحیح، غلط، نزده، نمره منفی (یک‌سوم امتیاز سؤال)، نمره، درصد، قبولی
   (نمره **بیش از** حد نصاب)، تفکیک درس. تکرار submit همان کارنامه را برمی‌گرداند. پایان زمان ← ارسال خودکار در مرورگر.

## ۳. ادمین

`POST /admin/lessons`، `GET|POST /admin/exams`، `PUT /admin/exams/:id`، `GET /admin/questions?examId&lessonId&q&page`،
`GET|POST|PUT /admin/questions/:id`. HTML سؤال و پاسخ تشریحی پاک‌سازی می‌شود. ویرایش گزینه‌ها بر اساس جایگاه است تا پاسخ‌های
قبلی به همان گزینه اشاره کنند؛ حذف گزینه‌ای که کاربران انتخاب کرده‌اند رد می‌شود (`OPTION_IN_USE`).

- رسانه پاسخ تشریحی: `POST /admin/questions/:id/explanation/image|audio`، `PUT …/explanation/video {url|null}`،
  `DELETE …/explanation/:part`.
- **ورود از اکسل** (`POST /admin/questions/import-excel`، فرم چندبخشی): ستون‌ها `سوال`، `گزینه۱`..`گزینه۶` (دست‌کم دو)، `پاسخ`
  (شماره گزینه صحیح، رقم فارسی هم قبول است)، `پاسخ تشریحی`، `سال`، `سختی` (۱ تا ۵)، `منبع` (کشوری/تألیفی). نام انگلیسی ستون‌ها
  (`question`، `a`..`f`، `answer`، `explanation`) هم شناخته می‌شود. فیلدهای اختیاری فرم: `examId` (ترتیب ردیف‌ها جایگاه سؤال در
  آزمون می‌شود)، `lessonId`، `isPublished`، `dryRun`. همه ردیف‌ها اول بررسی می‌شوند؛ با یک ردیف خطادار هیچ چیز وارد نمی‌شود و
  پاسخ `422 EXCEL_ROWS_INVALID` فهرست ردیف‌ها و خطاها را دارد. حداکثر ۵۰۰۰ ردیف و ۱۰ مگابایت.
- **ورود از Word** (`POST /admin/questions/import-word`، `word-questions.ts`؛ فیلدها `file`، `examId`، `lessonId`، `dryRun`؛ تا ۲۵ مگابایت):
  شروع سؤال «سؤال ۱» یا «۱- …»؛ گزینه‌ها «الف)» تا «و)»؛ پاسخ با «پاسخ صحیح: ب»، ✅ کنار گزینه، یا نام گزینه در پاسخ تشریحی؛ «موضوع:»
  در `questions.topic` می‌نشیند و سال آزمون به سؤال داده می‌شود. پاسخ هرگز حدس زده نمی‌شود: سؤال بی‌پاسخ یا با دو پاسخ متفاوت وارد
  نمی‌شود و در `problems` (`skipped: true`) می‌آید؛ پاسخی که فقط از متن تشریحی خوانده شده با هشدار وارد می‌شود. همه منتشرنشده‌اند.
  ورود دوباره فایل اصلاح‌شده در همان آزمون فقط سؤال‌های تازه را اضافه می‌کند (تطبیق با متن سؤال).
- انتشار گروهی: `POST /admin/questions/status` با `ids` یا `examId`. حذف: `DELETE /admin/questions/:id`؛ سؤالی که در آزمون کاربری
  آمده `409 QUESTION_IN_USE` می‌دهد و باید از انتشار خارج شود.

## ۴. پیش‌فرض‌های قابل تغییر (پرسش باز)

قفل پاسخ پس از نمایش؛ آستانه نمایش آمار (۲۰)؛ آزمون رایگان و پاسخ تشریحی اشتراکی در پنل «تنظیمات» (`DEC-075`)؛ مقیاس حد قبولی (`Q-017`).
