import { formatNumber } from "@/lib/format";

const DIFFICULTY = ["", "خیلی آسان", "آسان", "متوسط", "سخت", "خیلی سخت"];

interface HeaderQuestion {
  position: number;
  source: "national" | "authored";
  year: number | null;
  lesson: string | null;
  difficulty: number | null;
  percentCorrect: number | null;
}

/** Question header (reference spec §5.4): number, source, topic, difficulty, share of correct answers. */
export function QuestionHeader({ q, total }: { q: HeaderQuestion; total: number | null }) {
  const chips = [
    q.source === "national" ? `کشوری${q.year ? ` ${formatNumber(q.year)}` : ""}` : "تألیفی",
    q.lesson,
    q.difficulty ? `سختی: ${DIFFICULTY[q.difficulty]}` : null,
  ].filter((c): c is string => Boolean(c));
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-brand px-2 py-0.5 font-bold text-brand-contrast tabular-nums">
          سؤال {formatNumber(q.position + 1)}
          {total ? ` از ${formatNumber(total)}` : ""}
        </span>
        {chips.map((c) => (
          <span key={c} className="rounded-full border border-border px-2 py-0.5 text-muted">
            {c}
          </span>
        ))}
      </div>
      {q.percentCorrect !== null && <p className="text-xs text-muted">{formatNumber(q.percentCorrect)}٪ کاربران درست پاسخ داده‌اند</p>}
    </div>
  );
}
