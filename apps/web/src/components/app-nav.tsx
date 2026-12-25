"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

/**
 * Main navigation (reference spec §7.2): five sections, clinical assistant in
 * the middle and as the home page. Bottom bar on phones, a sidebar on the
 * right (start side in RTL) on wider screens.
 */
const ITEMS = [
  { href: "/flashcards", title: "فلش‌کارت", tour: "flashcards", icon: "M4 6h12v12H4zM8 3h12v12" },
  { href: "/exams", title: "آزمون", tour: "exams", icon: "M9 5h10M9 12h10M9 19h10M4 5l1 1 2-2M4 12l1 1 2-2M4 19l1 1 2-2" },
  { href: "/", title: "دستیار بالینی", tour: "clinical", icon: "M12 4v16M4 12h16", center: true },
  { href: "/library", title: "ویدیو و کتابخانه", tour: "library", icon: "M4 5h16v11H4zM10 8.5v4l3.5-2zM8 20h8" },
  { href: "/flashcards/desk", title: "میز مطالعه", tour: "desk", icon: "M3 9h18M5 9v10M19 9v10M7 9V5h10v4" },
] as const;

/** The item whose href is the longest prefix of the path ("/" also covers /clinical). */
function activeHref(path: string): string {
  if (path === "/" || path.startsWith("/clinical") || path.startsWith("/calculators")) return "/";
  let best = "";
  for (const i of ITEMS) if (i.href !== "/" && (path === i.href || path.startsWith(`${i.href}/`)) && i.href.length > best.length) best = i.href;
  if (!best && path.startsWith("/courses")) return "/library";
  return best;
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** The path is request data: read it under Suspense, the static shell shows no active item. */
export function AppNav() {
  return (
    <Suspense fallback={<NavShell active="" />}>
      <ActiveNav />
    </Suspense>
  );
}

function ActiveNav() {
  return <NavShell active={activeHref(usePathname())} />;
}

function NavShell({ active }: { active: string }) {
  return (
    <>
      <nav aria-label="بخش‌های اصلی" className="sticky top-0 hidden h-dvh w-52 shrink-0 flex-col gap-1 border-e border-border bg-surface p-3 md:flex">
        {ITEMS.map((i) => (
          <Link
            key={i.href}
            href={i.href}
            data-tour={i.tour}
            aria-current={active === i.href ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${active === i.href ? "bg-brand text-brand-contrast" : "text-muted hover:bg-background hover:text-foreground"}`}
          >
            <Icon d={i.icon} />
            {i.title}
          </Link>
        ))}
      </nav>
      <nav
        aria-label="بخش‌های اصلی"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {ITEMS.map((i) => {
          const on = active === i.href;
          return (
            <Link
              key={i.href}
              href={i.href}
              data-tour={i.tour}
              aria-current={on ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${on ? "text-brand" : "text-muted"}`}
            >
              {"center" in i ? (
                <span className={`-mt-6 flex h-12 w-12 items-center justify-center rounded-full border-4 border-background ${on ? "bg-brand text-brand-contrast" : "bg-foreground text-background"}`}>
                  <Icon d={i.icon} />
                </span>
              ) : (
                <Icon d={i.icon} />
              )}
              <span className="text-center leading-tight">{i.title}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
