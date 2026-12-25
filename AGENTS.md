# AGENTS.md — rules for coding agents (Antigravity / Gemini, Claude, others)

> خلاصه فارسی: این فایل قواعد کار عامل‌های کدنویسی در این مخزن است. اسناد پروژه فارسی‌اند، کد و
> کامنت‌ها انگلیسی. هیچ ادغامی به `main` بدون تأیید مالک محصول انجام نمی‌شود و داده واقعی کاربران هرگز
> وارد مخزن نمی‌شود. (این قواعد پیشنهادی‌اند تا مالک پرسش‌های ۱۳ تا ۱۸ را پاسخ دهد.)

## 1. Source of truth

Read these before changing behaviour. If code and these documents disagree, stop and report it.

| What | Where |
|---|---|
| Scope of version 1 | `docs/analysis/01-product-scope.md` |
| Business decisions (`DEC-###`) | `docs/analysis/02-decision-log.md` |
| Architecture and technology | `docs/analysis/03-architecture.md` |
| Open questions (`Q-###`) | `docs/analysis/04-open-questions.md` |
| **Start here: map, patterns, what is waiting on the owner** | `docs/engineering/HANDOFF.md` |
| How the code is organised | `docs/engineering/README.md` |
| Running, backups, monitoring, load tests | `docs/engineering/operations.md` |
| Lasting technical decisions | `docs/adr/` |
| Your task | `docs/tasks/TASK-###.md` |

Never decide a business rule yourself. If a task needs a rule that is not in the decision log,
write the question in your report and implement the smallest safe default behind a config value.

## 2. Hard rules

1. **No real data in git, logs, fixtures or tests.** Use fake data (mobiles in the `0999…` range).
   The previous system's export is never committed (`DEC-061`).
2. **No merge to `main`, no deploy, no production change.** Only the product owner merges.
3. **No secrets in code or git.** Configuration comes from environment variables validated in
   `apps/api/src/config/env.ts`; document every new variable in `.env.example`.
4. **Never edit an applied migration.** Change the schema in `apps/api/src/db/schema/*`, then run
   `pnpm db:generate` and commit the new SQL file. CI fails if schema and migrations differ.
5. **Money is integer Rial (`bigint`)**, never floats. Wallet changes go through `LedgerService`
   only; the ledger is append-only and the database rejects unbalanced transactions.
6. **Persian text that is searched** must go through `normalizePersian()` from `@tebyad/shared`
   on both write and query.
7. **Every external service sits behind an interface** (SMS, payment gateway, AI, push, storage)
   so it can be replaced.
8. **Do not weaken tests to make CI green**, do not skip or delete failing tests.
9. Do not add a new service, database, queue or major dependency without it being in
   `03-architecture.md` or an accepted ADR. Ask in your report instead.
10. Do not send user content to third-party services except where a decision allows it (`DEC-025`).

## 3. Workflow

1. Work on a branch `task/###-short-name` created from the latest `main` (or the base named in the task).
2. Small commits with clear messages (English). One task per pull request.
3. Before opening the PR, run from the repository root:
   ```bash
   pnpm install
   pnpm build:shared
   pnpm lint && pnpm typecheck && pnpm test
   pnpm --filter api test:e2e     # needs Postgres with pgvector (see README)
   ```
4. Write your report to `docs/reports/REPORT-TASK-###.md` (Persian): what you did, how you tested,
   what you did not do, open questions, risks.
5. Open a PR that links the task file. Claude reviews it on GitHub; the owner merges.

## 4. Code conventions

- TypeScript strict everywhere. ESM: relative imports end with `.js` in `apps/api` and `packages/shared`.
- API: one folder per feature under `apps/api/src/modules/<feature>/`; validate input with Zod
  schemas via `@Body({ schema })` / `@Query({ schema })`; throw `ApiError(status, CODE, persianMessage)`.
- Every route requires login unless decorated with `@Public()`.
- Pure business logic that the browser also needs (scoring, SM-2, normalization) goes to
  `packages/shared` with unit tests.
- Web: Next.js App Router, RTL-first (use logical Tailwind classes: `ms-`, `me-`, `ps-`, `pe-`,
  `start-`, `end-`). UI text is Persian. Read `apps/web/AGENTS.md` — this Next.js version differs
  from older ones (Cache Components are on).
- Tests: unit tests next to code (`*.spec.ts`), API e2e tests in `apps/api/test/` against a real database.
- External calls in e2e tests use small fake HTTP servers started in the test (see `assistant.e2e-spec.ts`,
  `monitoring.e2e-spec.ts`), never real providers.
- New env variable = `config/env.ts` (Zod, safe default) + `.env.example` + a line in `CHANGELOG.md`.
- Admin routes are behind TOTP for `ADMIN_MFA_ROLES`; e2e tests turn it off (`vitest.config.e2e.ts`) except `admin.e2e-spec.ts`.
