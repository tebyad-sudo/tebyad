import Link from "next/link";
import type { Metadata, Viewport } from "next";
import "@fontsource-variable/vazirmatn";
import "./globals.css";
import { SiteHeader } from "@/components/site-header";
import { AppNav } from "@/components/app-nav";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { ClientErrorReporter } from "@/components/error-reporter";
import { OnboardingTour } from "@/components/onboarding-tour";
import { UtmCapture } from "@/components/utm-capture";
import { ConnectionBanner } from "@/components/connection-banner";
import { SubscriptionPrompt } from "@/components/subscription-prompt";

const THEME_SCRIPT = `try{var t=localStorage.getItem('tebyad-theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}`;

export const metadata: Metadata = {
  title: { default: "طبیاد", template: "%s | طبیاد" },
  description: "آموزش پزشکی و دستیار بالینی",
  applicationName: "طبیاد",
};

export const viewport: Viewport = {
  themeColor: "#0043c6",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fa" dir="rtl" className="h-full antialiased" suppressHydrationWarning>
      <head>
        {/* Applies the saved light/dark choice before first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <ConnectionBanner />
        <SiteHeader />
        <div className="mx-auto flex w-full max-w-6xl flex-1">
          <AppNav />
          <main className="mx-auto w-full min-w-0 max-w-3xl flex-1 px-4 py-6">{children}</main>
        </div>
        <footer className="border-t border-border pt-4 pb-24 text-center text-xs text-muted md:pb-4">
          محتوای طبیاد جایگزین تشخیص و تصمیم پزشک نیست.
          <nav className="mt-2 flex justify-center gap-4">
            <Link href="/support">پشتیبانی</Link>
            <Link href="/certificates/verify">استعلام گواهی</Link>
            <Link href="/offline">کتابخانه آفلاین</Link>
          </nav>
        </footer>
        <ServiceWorkerRegister />
        <ClientErrorReporter />
        <UtmCapture />
        <OnboardingTour />
        <SubscriptionPrompt />
      </body>
    </html>
  );
}
