import Link from "next/link";
import { AccountLink } from "./account-link";

export function SiteHeader() {
  return (
    <header className="border-b border-border bg-surface">
      <nav className="mx-auto flex max-w-3xl items-center gap-4 px-4 py-3">
        <Link href="/" className="text-lg font-bold text-brand">
          طبیاد
        </Link>
        <Link href="/clinical" className="text-sm text-muted hover:text-foreground">
          دستیار بالینی
        </Link>
        <Link href="/plans" className="text-sm text-muted hover:text-foreground">
          اشتراک
        </Link>
        <div className="ms-auto">
          <AccountLink />
        </div>
      </nav>
    </header>
  );
}
