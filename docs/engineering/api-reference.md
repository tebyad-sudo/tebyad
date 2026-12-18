# مرجع API

نسخه سند: `v1.1` · کد: `0.3.0` · ۲۰۲۶-۱۲-۱۸

- پایه: `/api` (پشت Nginx همان دامنه سایت). بدنه‌ها JSON، مگر آپلودها (`multipart/form-data`).
- احراز هویت: کوکی `tebyad_session` (وب) یا هدر `Authorization: Bearer <token>`.
- «ورود» = کاربر واردشده؛ «نقش: x» = نقش ادمین x یا `super_admin`؛ «عمومی» = بدون ورود.
- مسیرهای محتوای پولی (`/clinical/articles/:id`، شروع آزمون، مطالعه فلش‌کارت، پخش ویدیو، آزمونک) اشتراک فعال می‌خواهند و در
  غیر این صورت `402 SUBSCRIPTION_REQUIRED` می‌دهند.
- مبلغ‌ها رشته ریالی‌اند (`"1000000"`) تا در JavaScript دقت از دست نرود.
- خطا: `{ "statusCode": 409, "code": "ANSWER_LOCKED", "message": "پیام فارسی قابل نمایش" }`. مرورگر بر اساس `code` تصمیم می‌گیرد.
- محدودیت نرخ: `RATE_LIMIT_PER_MINUTE` برای هر IP (`429`).
- خرید: هدر `Idempotency-Key` اجباری ([`payments.md`](payments.md)).
- مسیرهای ادمین برای نقش‌های `ADMIN_MFA_ROLES` پس از ورود، تأیید TOTP هم می‌خواهند: `403 MFA_ENROLLMENT_REQUIRED` یا
  `403 MFA_REQUIRED` ([`admin-security.md`](admin-security.md)).
- سلامت: `GET /api/health` (زنده بودن) و `GET /api/health/ready` (آمادگی؛ `503` یعنی افت) — [`operations.md`](operations.md).

جزئیات رفتار هر بخش: [آزمون](exams.md) · [فلش‌کارت](flashcards.md) · [پرداخت](payments.md) · [دوره و ویدیو](video-courses.md) ·
[پشتیبانی و اعلان](support-notifications.md) · [امنیت ادمین](admin-security.md) · [آفلاین و پوش](offline-pwa.md) ·
[دستیار و جستجو](assistant-search.md) · [ماشین‌حساب‌ها](calculators.md).

## فهرست کامل مسیرها

جدول زیر با `pnpm docs:api` از روی کنترلرها تولید شده است (همان محتوای `api-reference.generated.md`).

| ماژول | متد | مسیر | دسترسی | توضیح |
|---|---|---|---|---|
| admin | `GET` | `/api/admin/mfa` | ورود |  |
| admin | `POST` | `/api/admin/mfa/enroll` | ورود |  |
| admin | `POST` | `/api/admin/mfa/confirm` | ورود |  |
| admin | `POST` | `/api/admin/mfa/verify` | ورود |  |
| admin | `POST` | `/api/admin/mfa/recovery-codes` | ورود |  |
| admin | `GET` | `/api/admin/users` | نقش: support_agent, finance_admin |  |
| admin | `GET` | `/api/admin/users/:id` | نقش: support_agent, finance_admin |  |
| admin | `PUT` | `/api/admin/users/:id/roles` | نقش: super_admin |  |
| admin | `POST` | `/api/admin/users/:id/status` | نقش: super_admin |  |
| admin | `POST` | `/api/admin/users/:id/sessions/revoke` | نقش: support_agent |  |
| admin | `DELETE` | `/api/admin/users/:id/mfa` | نقش: super_admin |  |
| admin | `GET` | `/api/admin/audit-logs` | نقش: super_admin |  |
| assistant | `GET` | `/api/assistant/status` | ورود |  |
| assistant | `POST` | `/api/assistant/ask` | ورود | Extra per-IP burst limit on top of the daily quota: LLM calls cost money. |
| assistant | `POST` | `/api/assistant/queries/:id/feedback` | ورود |  |
| assistant | `GET` | `/api/assistant/queries` | ورود |  |
| assistant | `GET` | `/api/admin/assistant/review` | نقش: content_admin |  |
| auth | `POST` | `/api/auth/otp/request` | عمومی |  |
| auth | `POST` | `/api/auth/otp/verify` | عمومی | Returns `{ status: 'logged_in', user }` and sets the session cookie, or `{ status: 'session_limit', ticket, sessions }` when the user alread |
| auth | `POST` | `/api/auth/sessions/replace` | عمومی |  |
| auth | `POST` | `/api/auth/logout` | ورود |  |
| auth | `GET` | `/api/me/sessions` | ورود |  |
| auth | `DELETE` | `/api/me/sessions/:id` | ورود |  |
| billing | `GET` | `/api/plans` | عمومی |  |
| calculators | `GET` | `/api/calculators` | ورود |  |
| calculators | `GET` | `/api/calculators/:slug` | ورود |  |
| calculators | `POST` | `/api/calculators/:slug/compute` | ورود |  |
| calculators | `GET` | `/api/admin/calculators` | نقش: content_admin |  |
| calculators | `GET` | `/api/admin/calculators/:id` | نقش: content_admin |  |
| calculators | `POST` | `/api/admin/calculators/preview` | نقش: content_admin |  |
| calculators | `POST` | `/api/admin/calculators` | نقش: content_admin |  |
| calculators | `PUT` | `/api/admin/calculators/:id` | نقش: content_admin |  |
| calculators | `POST` | `/api/admin/calculators/:id/status` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/categories` | نقش: content_admin |  |
| clinical | `PATCH` | `/api/admin/clinical/categories/:id` | نقش: content_admin |  |
| clinical | `DELETE` | `/api/admin/clinical/categories/:id` | نقش: content_admin |  |
| clinical | `GET` | `/api/admin/clinical/articles` | نقش: content_admin |  |
| clinical | `GET` | `/api/admin/clinical/articles/:id` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles` | نقش: content_admin |  |
| clinical | `PUT` | `/api/admin/clinical/articles/:id` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles/:id/status` | نقش: content_admin |  |
| clinical | `GET` | `/api/admin/clinical/articles/:id/revisions` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles/:id/rollback` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles/import-docx` | نقش: content_admin | Word import (DEC-026). multipart/form-data: `file` (.docx), `categoryId`, optional `articleId` to create a new version of an existing articl |
| clinical | `GET` | `/api/me/bookmarks` | ورود |  |
| clinical | `PUT` | `/api/me/bookmarks/:articleId` | ورود |  |
| clinical | `DELETE` | `/api/me/bookmarks/:articleId` | ورود |  |
| clinical | `GET` | `/api/clinical/categories` | عمومی | Category tree is public (navigation, SEO); content needs an active subscription. |
| clinical | `GET` | `/api/clinical/search` | ورود |  |
| clinical | `GET` | `/api/clinical/offline/sync` | ورود | Offline library download (TASK-003). The device stores articles in IndexedDB and locks them after `accessEndsAt` or when it has not synced f |
| clinical | `GET` | `/api/clinical/articles/:id` | ورود |  |
| courses | `GET` | `/api/courses` | ورود |  |
| courses | `GET` | `/api/courses/:slug` | ورود |  |
| courses | `POST` | `/api/videos/:id/playback` | ورود |  |
| courses | `POST` | `/api/videos/:id/progress` | ورود |  |
| courses | `GET` | `/api/quizzes/:id` | ورود |  |
| courses | `POST` | `/api/quizzes/:id/attempts` | ورود |  |
| courses | `GET` | `/api/courses/:id/certificate` | ورود |  |
| courses | `POST` | `/api/courses/:id/certificate` | ورود |  |
| courses | `GET` | `/api/certificates/:id/pdf` | ورود |  |
| courses | `GET` | `/api/certificates/verify/:serial` | عمومی |  |
| courses | `GET` | `/api/media/hls/:videoId/:token/:file` | عمومی | HLS files. Public route (players do not send our auth header), protected by the signed, expiring token in the path. Playlists and segments o |
| courses | `GET` | `/api/admin/courses` | نقش: content_admin |  |
| courses | `GET` | `/api/admin/courses/:id` | نقش: content_admin |  |
| courses | `POST` | `/api/admin/courses` | نقش: content_admin |  |
| courses | `PUT` | `/api/admin/courses/:id` | نقش: content_admin |  |
| courses | `POST` | `/api/admin/courses/:id/chapters` | نقش: content_admin |  |
| courses | `POST` | `/api/admin/courses/videos` | نقش: content_admin | Large upload streamed to a temp file (never buffered in memory), then moved into storage. |
| courses | `POST` | `/api/admin/courses/videos/:id/transcode` | نقش: content_admin |  |
| courses | `POST` | `/api/admin/courses/:id/quizzes` | نقش: content_admin |  |
| courses | `POST` | `/api/admin/courses/:id/enrollments` | نقش: content_admin |  |
| exams | `GET` | `/api/exams` | ورود |  |
| exams | `GET` | `/api/exams/builder-options` | ورود |  |
| exams | `POST` | `/api/exam-attempts` | ورود |  |
| exams | `GET` | `/api/exam-attempts` | ورود |  |
| exams | `GET` | `/api/exam-attempts/:id` | ورود |  |
| exams | `GET` | `/api/exam-attempts/:id/questions/:position` | ورود |  |
| exams | `POST` | `/api/exam-attempts/:id/answers` | ورود |  |
| exams | `POST` | `/api/exam-attempts/:id/progress` | ورود |  |
| exams | `POST` | `/api/exam-attempts/:id/submit` | ورود |  |
| exams | `POST` | `/api/admin/lessons` | نقش: content_admin |  |
| exams | `GET` | `/api/admin/exams` | نقش: content_admin |  |
| exams | `POST` | `/api/admin/exams` | نقش: content_admin |  |
| exams | `PUT` | `/api/admin/exams/:id` | نقش: content_admin |  |
| exams | `GET` | `/api/admin/questions` | نقش: content_admin |  |
| exams | `GET` | `/api/admin/questions/:id` | نقش: content_admin |  |
| exams | `POST` | `/api/admin/questions` | نقش: content_admin |  |
| exams | `PUT` | `/api/admin/questions/:id` | نقش: content_admin |  |
| flashcards | `GET` | `/api/flashcards/decks` | ورود |  |
| flashcards | `GET` | `/api/flashcards/decks/:id/study` | ورود |  |
| flashcards | `GET` | `/api/flashcards/decks/:id/cards` | ورود | Offline download, page by page. |
| flashcards | `GET` | `/api/flashcards/states` | ورود |  |
| flashcards | `POST` | `/api/flashcards/reviews` | ورود |  |
| flashcards | `GET` | `/api/flashcards/media/:deckId/:file` | ورود | Card images/audio. Logged-in only; file names are content hashes so they cache forever. |
| flashcards | `GET` | `/api/admin/flashcards/decks` | نقش: content_admin |  |
| flashcards | `PUT` | `/api/admin/flashcards/decks/:id` | نقش: content_admin |  |
| flashcards | `POST` | `/api/admin/flashcards/import` | نقش: content_admin |  |
| health | `GET` | `/api/health` | عمومی | Liveness: process up and database reachable. Cheap; Docker/Nginx call it often. |
| health | `GET` | `/api/health/ready` | عمومی | Readiness/detail for Uptime Kuma: DB latency, connection pool use and job backlog. 503 when the DB is down or the backlog passes HEALTH_MAX_ |
| monitoring | `POST` | `/api/telemetry/client-error` | عمومی |  |
| notifications | `GET` | `/api/notifications/push-config` | عمومی |  |
| notifications | `GET` | `/api/me/notifications` | ورود |  |
| notifications | `POST` | `/api/me/notifications/:id/read` | ورود |  |
| notifications | `POST` | `/api/me/push-subscriptions` | ورود |  |
| notifications | `DELETE` | `/api/me/push-subscriptions` | ورود |  |
| payments | `POST` | `/api/payments/checkout` | ورود | Starts a purchase. Send a unique `Idempotency-Key` header per purchase attempt; retrying with the same key returns the same payment instead  |
| payments | `GET` | `/api/payments/callback` | عمومی | The gateway sends the user's browser here (GET or POST depending on provider). |
| payments | `POST` | `/api/payments/callback` | عمومی |  |
| payments | `GET` | `/api/payments/:id` | ورود |  |
| payments | `GET` | `/api/me/payments` | ورود |  |
| payments | `POST` | `/api/utm` | عمومی | Records a marketing touch (landing page with utm_* params). Works before login. |
| payments | `GET` | `/api/admin/plans` | نقش: finance_admin |  |
| payments | `POST` | `/api/admin/plans` | نقش: finance_admin |  |
| payments | `PUT` | `/api/admin/plans/:id` | نقش: finance_admin |  |
| payments | `POST` | `/api/admin/plans/:id/prices` | نقش: finance_admin |  |
| payments | `GET` | `/api/admin/discount-codes` | نقش: finance_admin |  |
| payments | `POST` | `/api/admin/discount-codes` | نقش: finance_admin |  |
| payments | `PUT` | `/api/admin/discount-codes/:id` | نقش: finance_admin |  |
| payments | `GET` | `/api/admin/payments` | نقش: finance_admin |  |
| payments | `POST` | `/api/admin/users/:id/grants` | نقش: finance_admin |  |
| payments | `POST` | `/api/admin/finance/reconcile` | نقش: finance_admin |  |
| support | `POST` | `/api/support/tickets` | ورود |  |
| support | `GET` | `/api/support/tickets` | ورود |  |
| support | `GET` | `/api/support/tickets/:id` | ورود |  |
| support | `POST` | `/api/support/tickets/:id/messages` | ورود |  |
| support | `POST` | `/api/support/tickets/:id/close` | ورود |  |
| support | `GET` | `/api/admin/support/tickets` | نقش: support_agent |  |
| support | `GET` | `/api/admin/support/tickets/:id` | نقش: support_agent |  |
| support | `POST` | `/api/admin/support/tickets/:id/messages` | نقش: support_agent |  |
| support | `PUT` | `/api/admin/support/tickets/:id` | نقش: support_agent |  |
| users | `GET` | `/api/me` | ورود |  |
| users | `PATCH` | `/api/me` | ورود |  |
| wallet | `GET` | `/api/me/wallet` | ورود |  |

<!-- 133 routes -->

<!-- 132 routes -->
