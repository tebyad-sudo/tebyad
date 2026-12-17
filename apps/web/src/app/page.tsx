import Link from "next/link";
import { Card } from "@/components/ui";

/** Modules of version 1 (DEC-004). Unbuilt modules are shown as "coming soon". */
const modules = [
  { href: "/clinical", title: "دستیار بالینی", desc: "دسته‌بندی‌ها، جستجو و اوردرها", ready: true },
  { href: null, title: "دستیار هوشمند", desc: "پاسخ بر اساس محتوای طبیاد با ارجاع", ready: false },
  { href: "/exams", title: "بانک آزمون و آزمون‌ساز", desc: "آزمون کشوری و تألیفی با گزارش", ready: true },
  { href: "/flashcards", title: "فلش‌کارت", desc: "مرور هوشمند، حتی آفلاین", ready: true },
  { href: "/courses", title: "دوره‌های ویدیویی", desc: "ویدیو، کوییز و گواهی", ready: true },
  { href: "/plans", title: "اشتراک", desc: "پلن‌ها و کیف پول", ready: true },
];

export default function Home() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">طبیاد</h1>
        <p className="mt-1 text-muted">آموزش پزشکی و دستیار بالینی</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {modules.map((m) => {
          const body = (
            <Card className={`h-full ${m.ready ? "hover:border-brand" : "opacity-60"}`}>
              <h2 className="font-bold">{m.title}</h2>
              <p className="mt-1 text-sm text-muted">{m.desc}</p>
              {!m.ready && <p className="mt-2 text-xs text-muted">به‌زودی</p>}
            </Card>
          );
          return m.href ? (
            <Link key={m.title} href={m.href}>
              {body}
            </Link>
          ) : (
            <div key={m.title}>{body}</div>
          );
        })}
      </div>
    </div>
  );
}
