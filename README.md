# طبیاد — بازسازی

آموزش پزشکی و دستیار بالینی. وب‌اپ PWA راست‌چین با پوسته اندروید (TWA).

- **تحلیل و تصمیم‌ها:** [`docs/`](docs/README.md)
- **قواعد عامل‌های کدنویسی (Antigravity و …):** [`AGENTS.md`](AGENTS.md)
- **شروع برای توسعه‌دهنده جدید:** [`docs/engineering/HANDOFF.md`](docs/engineering/HANDOFF.md)
- **ساختار کد:** [`docs/engineering/README.md`](docs/engineering/README.md)
- **نسخه فعلی:** `0.3.0` — [`CHANGELOG.md`](CHANGELOG.md)

## ساختار مخزن

```
apps/api         NestJS 12 + Drizzle ORM + PostgreSQL (pgvector, pg_trgm)
apps/web         Next.js 16 (App Router) + Tailwind 4، راست‌چین
packages/shared  منطق مشترک سرور و مرورگر: یکسان‌سازی فارسی، موبایل، نمره آزمون، SM-2، گواهی، ماشین‌حساب
infra/           Postgres + WAL-G، قالب Nginx، پشته پایش (Uptime Kuma + GlitchTip)
loadtest/        آزمون بار k6
docker-compose.yml
```

## اجرای محلی

پیش‌نیاز: Node.js 22، pnpm 10، و Docker (یا PostgreSQL 16 با افزونه pgvector).

```bash
cp .env.example .env                 # AUTH_PEPPER، POSTGRES_PASSWORD و HLS_LINK_SECRET را پر کنید (openssl rand -hex 32)
pnpm install
pnpm build:shared

# فقط دیتابیس با Docker:
docker compose up -d db
pnpm db:migrate && pnpm db:seed      # داده نمونه و ساختگی

pnpm dev:api                          # http://localhost:4000/api/health
pnpm dev:web                          # http://localhost:3000
```

در حالت توسعه، کد ورود (OTP) در لاگ API چاپ می‌شود (`SMS_PROVIDERS=console`). این حالت در production رد می‌شود.

کل پشته با Docker (Postgres، مهاجرت، API، وب و Nginx):

```bash
docker compose up -d --build         # http://localhost:8080
```

## آزمون‌ها

```bash
pnpm lint && pnpm typecheck && pnpm test     # واحد
pnpm --filter api test:e2e                   # یکپارچه روی Postgres واقعی (پایگاه tebyad_test)
```

آدرس پایگاه آزمون با `TEST_DATABASE_URL` قابل تغییر است. CI همین مراحل را در GitHub Actions اجرا می‌کند.
