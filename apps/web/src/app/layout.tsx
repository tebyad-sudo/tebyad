import Link from "next/link";
import type { Metadata, Viewport } from "next";
import "@fontsource-variable/vazirmatn";
import "./globals.css";
import { SiteHeader } from "@/components/site-header";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { ClientErrorReporter } from "@/components/error-reporter";
import { OnboardingTour } from "@/components/onboarding-tour";

export const metadata: Metadata = {
  title: { default: "طبیاد", template: "%s | طبیاد" },
  description: "آموزش پزشکی و دستیار بالینی",
  applicationName: "طبیاد",
};

export const viewport: Viewport = {
  themeColor: "#0f766e",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fa" dir="rtl" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <SiteHeader />
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">{children}</main>
        <footer className="border-t border-border py-4 text-center text-xs text-muted">
          محتوای طبیاد جایگزین تشخیص و تصمیم پزشک نیست.
          <nav className="mt-2 flex justify-center gap-4">
            <Link href="/support">پشتیبانی</Link>
            <Link href="/certificates/verify">استعلام گواهی</Link>
            <Link href="/offline">کتابخانه آفلاین</Link>
          </nav>
        </footer>
        <ServiceWorkerRegister />
        <ClientErrorReporter />
        <OnboardingTour />
      </body>
    </html>
  );
}
