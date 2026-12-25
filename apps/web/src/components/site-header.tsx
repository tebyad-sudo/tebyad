import Link from "next/link";
import { AccountLink } from "./account-link";

export function SiteHeader() {
  return (
    <header className="border-b border-border bg-surface">
      <nav className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <Link href="/" className="text-lg font-bold text-brand">
          طبیاد
        </Link>
        <Link href="/clinical" data-tour="clinical" className="text-sm text-muted hover:text-foreground">
          دستیار بالینی
        </Link>
        <Link href="/assistant" data-tour="assistant" className="text-sm text-muted hover:text-foreground">
          دستیار هوشمند
        </Link>
        <Link href="/exams" data-tour="exams" className="text-sm text-muted hover:text-foreground">
          آزمون
        </Link>
        <Link href="/flashcards" data-tour="flashcards" className="text-sm text-muted hover:text-foreground">
          فلش‌کارت
        </Link>
        <Link href="/library" data-tour="library" className="text-sm text-muted hover:text-foreground">
          کتابخانه
        </Link>
        <Link href="/plans" data-tour="plans" className="text-sm text-muted hover:text-foreground">
          اشتراک
        </Link>
        <div className="ms-auto" data-tour="account">
          <AccountLink />
        </div>
      </nav>
    </header>
  );
}
