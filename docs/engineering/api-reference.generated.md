| ماژول | متد | مسیر | دسترسی | توضیح |
|---|---|---|---|---|
| account | `POST` | `/api/me/mobile/request` | ورود |  |
| account | `POST` | `/api/me/mobile/confirm` | ورود |  |
| account | `GET` | `/api/me/code` | ورود |  |
| account | `GET` | `/api/admin/users/by-code/:code` | نقش: support_agent |  |
| account | `POST` | `/api/admin/users/:id/mobile` | نقش: support_agent |  |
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
| catalog | `GET` | `/api/admin/catalog/products` | نقش: content_admin, finance_admin |  |
| catalog | `POST` | `/api/admin/catalog/products` | نقش: content_admin, finance_admin |  |
| catalog | `GET` | `/api/admin/catalog/products/:id` | نقش: content_admin, finance_admin |  |
| catalog | `PUT` | `/api/admin/catalog/products/:id` | نقش: content_admin, finance_admin |  |
| catalog | `DELETE` | `/api/admin/catalog/products/:id` | نقش: content_admin, finance_admin |  |
| catalog | `POST` | `/api/admin/catalog/products/:id/restore` | نقش: content_admin, finance_admin |  |
| catalog | `POST` | `/api/admin/catalog/products/:id/cover` | نقش: content_admin, finance_admin |  |
| catalog | `POST` | `/api/admin/catalog/products/:id/gallery` | نقش: content_admin, finance_admin |  |
| catalog | `PUT` | `/api/admin/catalog/products/:id/gallery` | نقش: content_admin, finance_admin | Reorder or remove gallery images. |
| catalog | `PUT` | `/api/admin/catalog/products/:id/book-file` | نقش: content_admin, finance_admin |  |
| catalog | `PUT` | `/api/admin/catalog/products/:id/book-preview` | نقش: content_admin, finance_admin |  |
| catalog | `POST` | `/api/admin/catalog/products/:id/episodes` | نقش: content_admin, finance_admin |  |
| catalog | `PUT` | `/api/admin/catalog/products/:id/episodes/:episodeId` | نقش: content_admin, finance_admin |  |
| catalog | `DELETE` | `/api/admin/catalog/products/:id/episodes/:episodeId` | نقش: content_admin, finance_admin |  |
| catalog | `POST` | `/api/admin/catalog/products/:id/grants` | نقش: content_admin, finance_admin |  |
| catalog | `DELETE` | `/api/admin/catalog/products/:id/grants/:userId` | نقش: content_admin, finance_admin |  |
| catalog | `GET` | `/api/catalog/mine` | ورود |  |
| catalog | `GET` | `/api/catalog/item/:slug` | ورود |  |
| catalog | `GET` | `/api/catalog/:kind` | عمومی | Public shop window: no login needed to browse. The same for everyone, so Nginx and browsers may cache it briefly (DEC-071); access is per us |
| catalog | `GET` | `/api/media/products/:productId/public/:file` | عمومی | Covers and gallery images: public, cached forever (content-hash names). |
| catalog | `GET` | `/api/media/products/:productId/link` | ورود |  |
| catalog | `GET` | `/api/media/products/:productId/:file` | ورود |  |
| clinical | `GET` | `/api/admin/clinical/search-gaps` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/categories` | نقش: content_admin |  |
| clinical | `PATCH` | `/api/admin/clinical/categories/:id` | نقش: content_admin |  |
| clinical | `DELETE` | `/api/admin/clinical/categories/:id` | نقش: content_admin |  |
| clinical | `GET` | `/api/admin/clinical/articles` | نقش: content_admin |  |
| clinical | `GET` | `/api/admin/clinical/articles/:id` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles` | نقش: content_admin |  |
| clinical | `PUT` | `/api/admin/clinical/articles/:id` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles/status` | نقش: content_admin | Publish or archive a selection, or all drafts of a category at once. |
| clinical | `POST` | `/api/admin/clinical/articles/:id/status` | نقش: content_admin |  |
| clinical | `GET` | `/api/admin/clinical/articles/:id/revisions` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles/:id/rollback` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles/import-docx` | نقش: content_admin | Word import (DEC-026). multipart/form-data: `file` (.docx), `categoryId`, optional `articleId` to create a new version of an existing articl |
| clinical | `POST` | `/api/admin/clinical/articles/import-docx-bulk` | نقش: content_admin | Bulk Word import (DEC-084, ~3000 files): up to DOCX_BULK_MAX files per request, all into one category as drafts. A file whose title already  |
| clinical | `POST` | `/api/admin/clinical/articles/import-excel` | نقش: content_admin | Short entries from Excel, one row each (medical dictionary). dryRun=true only checks. |
| clinical | `GET` | `/api/me/bookmarks` | ورود |  |
| clinical | `PUT` | `/api/me/bookmarks/:articleId` | ورود |  |
| clinical | `DELETE` | `/api/me/bookmarks/:articleId` | ورود |  |
| clinical | `POST` | `/api/admin/clinical/articles/:id/cover` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles/:id/gallery` | نقش: content_admin |  |
| clinical | `PUT` | `/api/admin/clinical/articles/:id/gallery` | نقش: content_admin |  |
| clinical | `POST` | `/api/admin/clinical/articles/:id/audio` | نقش: content_admin | Explanation audio as a file (mp3, m4a, ogg). |
| clinical | `PUT` | `/api/admin/clinical/articles/:id/media` | نقش: content_admin | Explanation audio/video as an https link, or null to remove the media. |
| clinical | `GET` | `/api/media/clinical-inline/:file` | عمومی |  |
| clinical | `GET` | `/api/media/clinical/:id/public/:file` | عمومی |  |
| clinical | `GET` | `/api/media/clinical/:id/link` | ورود | 302 to the external media only after the subscription check; the link is never in the page. |
| clinical | `GET` | `/api/media/clinical/:id/:file` | ورود |  |
| clinical | `GET` | `/api/clinical/categories` | عمومی | Category tree is public (navigation, SEO); content needs an active subscription. |
| clinical | `GET` | `/api/clinical/categories/:id/articles` | عمومی | Articles of a category subtree, most viewed first (paged). |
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
| courses | `POST` | `/api/admin/courses/videos/:id/poster` | نقش: content_admin | Thumbnail of a video (jpg, png, webp, gif; up to 5 MB). |
| courses | `PATCH` | `/api/admin/courses/chapters/:id` | نقش: content_admin |  |
| courses | `DELETE` | `/api/admin/courses/chapters/:id` | نقش: content_admin |  |
| courses | `PATCH` | `/api/admin/courses/videos/:id` | نقش: content_admin |  |
| courses | `DELETE` | `/api/admin/courses/videos/:id` | نقش: content_admin |  |
| courses | `POST` | `/api/admin/courses/videos/:id/transcode` | نقش: content_admin |  |
| courses | `POST` | `/api/admin/courses/:id/quizzes` | نقش: content_admin |  |
| courses | `POST` | `/api/admin/courses/:id/enrollments` | نقش: content_admin |  |
| desk | `GET` | `/api/me/desk` | ورود |  |
| desk | `GET` | `/api/me/inbox` | ورود |  |
| desk | `GET` | `/api/me/certificates` | ورود | The user's course certificates (profile page, reference spec §7.2). |
| desk | `GET` | `/api/section-search` | عمومی |  |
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
| exams | `POST` | `/api/admin/questions/import-excel` | نقش: content_admin | ADM-01: questions from an .xlsx (columns in docs/engineering/exams.md). dryRun=true only checks. |
| exams | `POST` | `/api/admin/questions/import-word` | نقش: content_admin | Questions from a Word file; problems are listed and left out. dryRun=true only checks. Always unpublished. |
| exams | `POST` | `/api/admin/questions/status` | نقش: content_admin |  |
| exams | `GET` | `/api/admin/questions` | نقش: content_admin |  |
| exams | `GET` | `/api/admin/questions/:id` | نقش: content_admin |  |
| exams | `POST` | `/api/admin/questions` | نقش: content_admin |  |
| exams | `PUT` | `/api/admin/questions/:id` | نقش: content_admin |  |
| exams | `DELETE` | `/api/admin/questions/:id` | نقش: content_admin |  |
| exams | `POST` | `/api/admin/questions/:id/explanation/image` | نقش: content_admin |  |
| exams | `POST` | `/api/admin/questions/:id/explanation/audio` | نقش: content_admin |  |
| exams | `PUT` | `/api/admin/questions/:id/explanation/video` | نقش: content_admin |  |
| exams | `DELETE` | `/api/admin/questions/:id/explanation/:part` | نقش: content_admin |  |
| exams | `GET` | `/api/media/questions/:id/video` | ورود |  |
| exams | `GET` | `/api/media/questions/:id/:file` | ورود |  |
| flashcards | `GET` | `/api/flashcards/groups` | ورود | Shelves of decks (e.g. by field of study), as arranged in the previous system. |
| flashcards | `GET` | `/api/flashcards/decks` | ورود |  |
| flashcards | `GET` | `/api/flashcards/desk` | ورود | «میز مطالعه» with both progress bars per deck. |
| flashcards | `GET` | `/api/flashcards/desk/study` | ورود | Interleaved session over all desk decks. |
| flashcards | `PUT` | `/api/flashcards/desk/:deckId` | ورود |  |
| flashcards | `DELETE` | `/api/flashcards/desk/:deckId` | ورود |  |
| flashcards | `GET` | `/api/flashcards/decks/:id/study` | ورود |  |
| flashcards | `GET` | `/api/flashcards/decks/:id/cards` | ورود | Offline download, page by page. |
| flashcards | `GET` | `/api/flashcards/states` | ورود |  |
| flashcards | `POST` | `/api/flashcards/reviews` | ورود |  |
| flashcards | `GET` | `/api/flashcards/media/:deckId/:file` | ورود | Card images/audio. Logged-in only; file names are content hashes so they cache forever. |
| flashcards | `GET` | `/api/admin/flashcards/decks` | نقش: content_admin |  |
| flashcards | `PUT` | `/api/admin/flashcards/decks/:id` | نقش: content_admin |  |
| flashcards | `POST` | `/api/admin/flashcards/import-excel` | نقش: content_admin | ADM-01: cards from an .xlsx (front, back, chapter, id). dryRun=true only checks. |
| flashcards | `POST` | `/api/admin/flashcards/import` | نقش: content_admin |  |
| health | `GET` | `/api/health` | عمومی | Liveness: process up and database reachable. Cheap; Docker/Nginx call it often. |
| health | `GET` | `/api/health/ready` | عمومی | Readiness/detail for Uptime Kuma: DB latency, connection pool use and job backlog. 503 when the DB is down or the backlog passes HEALTH_MAX_ |
| kpi | `GET` | `/api/admin/kpis` | نقش: ...ALL_KPI_ROLES |  |
| kpi | `GET` | `/api/admin/kpis/export.xlsx` | نقش: ...ALL_KPI_ROLES |  |
| kpi | `GET` | `/api/admin/kpis/export.csv` | نقش: ...ALL_KPI_ROLES |  |
| kpi | `GET` | `/api/admin/finance/manual-entries` | نقش: finance_admin, ads_admin |  |
| kpi | `POST` | `/api/admin/finance/manual-entries` | نقش: finance_admin, ads_admin |  |
| kpi | `DELETE` | `/api/admin/finance/manual-entries/:id` | نقش: finance_admin, ads_admin |  |
| legacy | `GET` | `/api/media/legacy/*path` | ورود |  |
| loyalty | `GET` | `/api/admin/loyalty/summary` | نقش: ads_admin |  |
| loyalty | `GET` | `/api/admin/loyalty/users` | نقش: ads_admin |  |
| loyalty | `GET` | `/api/admin/loyalty/export.xlsx` | نقش: ads_admin |  |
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
| payments | `GET` | `/api/admin/renewal-funnel` | نقش: finance_admin |  |
| payments | `GET` | `/api/admin/discount-codes` | نقش: finance_admin |  |
| payments | `POST` | `/api/admin/discount-codes` | نقش: finance_admin |  |
| payments | `PUT` | `/api/admin/discount-codes/:id` | نقش: finance_admin |  |
| payments | `GET` | `/api/admin/payments` | نقش: finance_admin |  |
| payments | `POST` | `/api/admin/users/:id/grants` | نقش: finance_admin |  |
| payments | `POST` | `/api/admin/finance/reconcile` | نقش: finance_admin |  |
| settings | `GET` | `/api/admin/settings` | نقش: super_admin |  |
| settings | `PUT` | `/api/admin/settings` | نقش: super_admin |  |
| support | `POST` | `/api/support/tickets` | ورود |  |
| support | `GET` | `/api/support/tickets` | ورود |  |
| support | `GET` | `/api/support/tickets/:id` | ورود |  |
| support | `POST` | `/api/support/tickets/:id/messages` | ورود |  |
| support | `POST` | `/api/support/tickets/:id/close` | ورود |  |
| support | `POST` | `/api/support/tickets/:id/rating` | ورود |  |
| support | `GET` | `/api/admin/support/tickets` | نقش: support_agent |  |
| support | `GET` | `/api/admin/support/tickets/:id` | نقش: support_agent |  |
| support | `POST` | `/api/admin/support/tickets/:id/messages` | نقش: support_agent |  |
| support | `PUT` | `/api/admin/support/tickets/:id` | نقش: support_agent |  |
| users | `GET` | `/api/me` | ورود |  |
| users | `PATCH` | `/api/me` | ورود |  |
| users | `POST` | `/api/me/onboarding` | ورود |  |
| wallet | `GET` | `/api/me/wallet` | ورود |  |

<!-- 214 routes -->
