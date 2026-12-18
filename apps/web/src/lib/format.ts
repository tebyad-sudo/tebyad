const dateFmt = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" });
const numFmt = new Intl.NumberFormat("fa-IR");

export const formatDateTime = (iso: string | Date) => dateFmt.format(new Date(iso));
export const formatNumber = (n: number | bigint) => numFmt.format(n);

/** Rial string from the API -> "۱۰۰٬۰۰۰ تومان" */
export function formatTomanFromRial(rial: string): string {
  return `${numFmt.format(BigInt(rial) / 10n)} تومان`;
}
