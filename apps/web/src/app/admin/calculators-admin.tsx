"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, SecondaryButton, Textarea } from "@/components/ui";

interface Row { id: string; slug: string; title: string; status: string }
interface TestOutcome { index: number; passed: boolean; problems: string[] }

const EXAMPLE_DEFINITION = JSON.stringify(
  {
    inputs: [
      { key: "weight", label: "وزن", type: "number", unit: "kg", min: 1, max: 400 },
      { key: "height", label: "قد", type: "number", unit: "cm", min: 30, max: 250 },
    ],
    variables: [{ key: "h_m", expr: "height / 100" }],
    outputs: [{ key: "bmi", label: "نمایه توده بدن", expr: "weight / h_m ^ 2", decimals: 1, bands: [{ when: "bmi < 25", text: "طبیعی", level: "normal" }, { when: "true", text: "بالا", level: "warning" }] }],
    references: ["منبع فرمول را اینجا بنویسید"],
  },
  null,
  2,
);
const EXAMPLE_TESTS = JSON.stringify([{ inputs: { weight: 70, height: 175 }, expected: { bmi: 22.9 }, tolerance: 0.05 }], null, 2);

/**
 * Calculator editor (architecture row 18). Formulas use the safe expression language
 * documented in docs/engineering/calculators.md. Publishing requires passing test cases;
 * any later edit returns the calculator to draft.
 */
export function CalculatorsAdmin() {
  const list = useApi<Row[]>("/admin/calculators");
  const [editing, setEditing] = useState<string | null>(null);
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [definition, setDefinition] = useState(EXAMPLE_DEFINITION);
  const [tests, setTests] = useState(EXAMPLE_TESTS);
  const [result, setResult] = useState<{ errors: string[]; tests: TestOutcome[] } | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const parse = () => ({ definition: JSON.parse(definition) as unknown, testCases: JSON.parse(tests) as unknown });

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setError("");
    setMsg("");
    try {
      await fn();
      setMsg(done);
      list.reload();
    } catch (e) {
      const err = toApiError(e);
      if (e instanceof SyntaxError) setError(`JSON نامعتبر: ${e.message}`);
      else setError(err.body.errors ? `${err.message}: ${(err.body.errors as string[]).join(" | ")}` : err.message);
      if (err.body.tests) setResult({ errors: [], tests: err.body.tests as TestOutcome[] });
    }
  };

  const load = async (id: string) => {
    const c = await api<{ id: string; slug: string; title: string; definition: unknown; testCases: unknown }>(`/admin/calculators/${id}`);
    setEditing(c.id);
    setSlug(c.slug);
    setTitle(c.title);
    setDefinition(JSON.stringify(c.definition, null, 2));
    setTests(JSON.stringify(c.testCases, null, 2));
    setResult(null);
  };

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">ماشین‌حساب‌های پزشکی</h2>
      <ul className="flex flex-wrap gap-2 text-sm">
        {list.data?.map((c) => (
          <li key={c.id}>
            <button className="rounded-lg border border-border px-2 py-1" onClick={() => load(c.id)}>
              {c.title} <span className="text-xs text-muted">({c.status === "published" ? "منتشر" : c.status === "draft" ? "پیش‌نویس" : "بایگانی"})</span>
            </button>
          </li>
        ))}
        <li>
          <button className="rounded-lg border border-dashed border-border px-2 py-1" onClick={() => { setEditing(null); setSlug(""); setTitle(""); setDefinition(EXAMPLE_DEFINITION); setTests(EXAMPLE_TESTS); setResult(null); }}>
            + جدید
          </button>
        </li>
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="عنوان" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Input label="نامک (انگلیسی، مثل bmi)" dir="ltr" value={slug} onChange={(e) => setSlug(e.target.value)} />
      </div>
      <Textarea label="تعریف (JSON)" dir="ltr" rows={12} className="font-mono text-xs" value={definition} onChange={(e) => setDefinition(e.target.value)} />
      <Textarea label="نمونه‌های آزمون (JSON)" dir="ltr" rows={5} className="font-mono text-xs" value={tests} onChange={(e) => setTests(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <SecondaryButton onClick={() => run(async () => setResult(await api("/admin/calculators/preview", { method: "POST", json: parse() })), "بررسی انجام شد")}>
          بررسی و اجرای آزمون‌ها
        </SecondaryButton>
        <Button
          onClick={() =>
            run(async () => {
              const body = { slug, title, ...parse() };
              const saved = await api<{ id: string; tests: TestOutcome[] }>(editing ? `/admin/calculators/${editing}` : "/admin/calculators", { method: editing ? "PUT" : "POST", json: body });
              setEditing(saved.id);
              setResult({ errors: [], tests: saved.tests });
            }, "ذخیره شد (پیش‌نویس)")
          }
        >
          ذخیره
        </Button>
        {editing && (
          <SecondaryButton onClick={() => run(() => api(`/admin/calculators/${editing}/status`, { method: "POST", json: { status: "published" } }), "منتشر شد")}>
            انتشار
          </SecondaryButton>
        )}
      </div>
      {result && (
        <div className="space-y-1 text-sm">
          {result.errors.map((e) => (
            <p key={e} className="text-danger" dir="ltr">{e}</p>
          ))}
          {result.tests.map((t) => (
            <p key={t.index} className={t.passed ? "text-success" : "text-danger"}>
              آزمون {t.index + 1}: {t.passed ? "درست" : <span dir="ltr">{t.problems.join("; ")}</span>}
            </p>
          ))}
        </div>
      )}
      {msg && <p className="text-sm text-success">{msg}</p>}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
