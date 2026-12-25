/** Shapes of /api/catalog/* (ADR-0015). */
export type ProductKind = "course" | "channel" | "podcast" | "book" | "flashcard_deck";
export type AccessMode = "free" | "subscription" | "purchase" | "subscription_or_purchase";

export interface Price {
  listRial: string;
  payableRial: string;
  onSale: boolean;
  saleEndsAt: string | null;
}

export interface ProductCard {
  id: string;
  kind: ProductKind;
  slug: string;
  title: string;
  summary: string | null;
  coverUrl: string | null;
  accessMode: AccessMode;
  accessDays: number | null;
  price: Price | null;
}

export interface ProductDetail extends ProductCard {
  description: string | null;
  gallery: string[];
  access: { canUse: boolean; reason: "free" | "subscription" | "owned" | null; endsAt: string | null };
  podcast?: {
    host: string | null;
    episodes: { id: string; title: string; descriptionHtml: string | null; durationSeconds: number | null; isFreePreview: boolean; audio: { kind: "upload" | "link"; url: string } | null }[];
  };
  book?: { author: string | null; publisher: string | null; pages: number | null; file: { kind: "upload" | "link"; url: string } | null; preview: { url: string } | null };
}

export interface OwnedProduct extends ProductCard {
  endsAt: string | null;
  active: boolean;
}

export const LIBRARY_TABS: { kind: ProductKind; label: string }[] = [
  { kind: "course", label: "دوره‌ها" },
  { kind: "channel", label: "کانال‌ها" },
  { kind: "podcast", label: "پادکست‌ها" },
  { kind: "book", label: "کتاب‌ها" },
  { kind: "flashcard_deck", label: "فلش‌کارت" },
];

export const ACCESS_LABEL: Record<AccessMode, string> = {
  free: "رایگان",
  subscription: "با اشتراک",
  purchase: "خرید جداگانه",
  subscription_or_purchase: "با اشتراک یا خرید",
};

/** Where the learner actually uses a product once they have access. */
export function openHref(p: { kind: ProductKind; slug: string; id: string }): string | null {
  if (p.kind === "course" || p.kind === "channel") return `/courses/${p.slug}`;
  if (p.kind === "flashcard_deck") return `/flashcards`;
  return null; // podcasts and books open on the product page itself
}

/** "تا ۳ روز دیگر" style countdown for a sale end. */
export function saleCountdown(iso: string, now = Date.now()): string {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return "تمام شد";
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `${new Intl.NumberFormat("fa-IR").format(days)} روز دیگر`;
  const hours = Math.max(1, Math.floor(ms / 3_600_000));
  return `${new Intl.NumberFormat("fa-IR").format(hours)} ساعت دیگر`;
}
