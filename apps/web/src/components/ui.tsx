import Link from "next/link";
import { isolateLatinLines } from "@tebyad/shared";
import type React from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-border bg-surface p-5 ${className}`}>{children}</section>;
}

export function Button({ className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={`rounded-xl bg-brand px-4 py-2.5 text-brand-contrast transition disabled:opacity-50 ${className}`}
      {...props}
    />
  );
}

export function SecondaryButton({ className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={`rounded-xl border border-border px-4 py-2.5 transition disabled:opacity-50 ${className}`} {...props} />;
}

export function Input({ label, className = "", ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm text-muted">{label}</span>
      <input
        className={`w-full rounded-xl border border-border bg-background px-3 py-2.5 outline-none focus:border-brand ${className}`}
        {...props}
      />
    </label>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {children}
    </p>
  );
}

/** Skeleton loader (reference spec §7.1); the text stays for screen readers. */
export function Loading() {
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">در حال بارگذاری…</span>
      <div className="skeleton h-5 w-2/5" />
      <div className="skeleton h-20" />
      <div className="skeleton h-20" />
    </div>
  );
}

/** Standard error card: login link on 401, plans link on 402. */
export function ErrorCard({ error }: { error: { status: number; message: string } }) {
  return (
    <Card className="space-y-3">
      <p>{error.message}</p>
      {error.status === 401 && (
        <Link href="/login" className="text-brand">
          ورود به حساب
        </Link>
      )}
      {error.status === 402 && (
        <Link href="/plans" className="text-brand">
          مشاهده اشتراک‌ها
        </Link>
      )}
    </Card>
  );
}

export function Select({ label, children, className = "", ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm text-muted">{label}</span>
      <select className={`w-full rounded-xl border border-border bg-background px-3 py-2.5 outline-none focus:border-brand ${className}`} {...props}>
        {children}
      </select>
    </label>
  );
}

export function Textarea({ label, className = "", ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm text-muted">{label}</span>
      <textarea className={`w-full rounded-xl border border-border bg-background px-3 py-2.5 outline-none focus:border-brand ${className}`} {...props} />
    </label>
  );
}

/** Admin-sanitized HTML from the API (server runs sanitize-html before storing). */
export function Html({ html, className = "" }: { html: string; className?: string }) {
  return <div className={`prose-fa ${className}`} dangerouslySetInnerHTML={{ __html: isolateLatinLines(html) }} />;
}
