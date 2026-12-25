import Link from "next/link";
import { ACCESS_LABEL, type ProductCard as Card } from "@/lib/catalog";
import { formatTomanFromRial } from "@/lib/format";

/** Shop card: cover, title, access mode and price (struck list price during a sale). */
export function ProductCard({ p }: { p: Card }) {
  return (
    <Link href={`/library/${p.slug}`} className="flex gap-3 rounded-2xl border border-border bg-surface p-3 hover:border-brand">
      {p.coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.coverUrl} alt="" loading="lazy" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
      ) : (
        <div className="h-20 w-20 shrink-0 rounded-xl bg-border" aria-hidden="true" />
      )}
      <div className="min-w-0 space-y-1">
        <h3 className="truncate font-bold">{p.title}</h3>
        {p.summary && <p className="line-clamp-2 text-sm text-muted">{p.summary}</p>}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="rounded-md bg-brand/10 px-1.5 py-0.5 text-brand">{ACCESS_LABEL[p.accessMode]}</span>
          {p.price && <span className="font-bold">{formatTomanFromRial(p.price.payableRial)}</span>}
          {p.price?.onSale && <s className="text-muted">{formatTomanFromRial(p.price.listRial)}</s>}
        </div>
      </div>
    </Link>
  );
}
