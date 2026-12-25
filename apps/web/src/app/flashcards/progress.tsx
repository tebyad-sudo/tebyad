import { formatNumber } from "@/lib/format";

/** The two bars of the reference spec: studied at least once, and mastered (consolidated). */
export function DeckProgress({ total, studied, mastered }: { total: number; studied: number; mastered: number }) {
  const pct = (n: number) => (total > 0 ? Math.min(100, Math.round((n / total) * 100)) : 0);
  return (
    <div className="space-y-1.5 text-xs">
      <Bar label="مطالعه‌شده" value={pct(studied)} className="bg-brand/60" />
      <Bar label="تثبیت‌شده" value={pct(mastered)} className="bg-brand" />
    </div>
  );
}

function Bar({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div>
      <div className="flex justify-between text-muted">
        <span>{label}</span>
        <span>٪{formatNumber(value)}</span>
      </div>
      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-border" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${className}`} style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}
