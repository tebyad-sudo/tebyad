export const KINDS = [
  { key: "course", label: "دوره" },
  { key: "channel", label: "کانال تب‌تیوب" },
  { key: "podcast", label: "پادکست" },
  { key: "book", label: "کتاب" },
  { key: "flashcard_deck", label: "فلش‌کارت" },
] as const;
export type Kind = (typeof KINDS)[number]["key"];

export const ACCESS_MODES = [
  { key: "free", label: "رایگان (همه کاربران واردشده)" },
  { key: "subscription", label: "فقط با اشتراک" },
  { key: "purchase", label: "فقط خرید جداگانه" },
  { key: "subscription_or_purchase", label: "اشتراک یا خرید جداگانه" },
] as const;
export type AccessMode = (typeof ACCESS_MODES)[number]["key"];

export interface AdminProduct {
  id: string;
  kind: Kind;
  slug: string;
  title: string;
  summary: string | null;
  description: string | null;
  coverPath: string | null;
  gallery: string[];
  accessMode: AccessMode;
  priceRial: string | null;
  salePriceRial: string | null;
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  accessDays: number | null;
  isPublished: boolean;
  sortOrder: number;
  deletedAt: string | null;
}

export interface Episode {
  id: string;
  title: string;
  descriptionHtml: string | null;
  durationSeconds: number | null;
  audioKey: string | null;
  audioUrl: string | null;
  isFreePreview: boolean;
  sortOrder: number;
}

export interface AdminProductDetail extends AdminProduct {
  owners: number;
  course?: { certificateThresholdPercent: number } | null;
  podcast?: { host: string | null } | null;
  episodes?: Episode[];
  book?: { author: string | null; publisher: string | null; pages: number | null; fileKey: string | null; fileUrl: string | null; previewKey: string | null } | null;
  deck?: { cardCount: number } | null;
}

export const kindLabel = (k: Kind) => KINDS.find((x) => x.key === k)?.label ?? k;
export const modeLabel = (m: AccessMode) => ACCESS_MODES.find((x) => x.key === m)?.label ?? m;
