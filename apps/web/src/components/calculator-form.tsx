"use client";

import { type CalculatorDefinition, type CalculatorResult, runCalculator } from "@tebyad/shared";
import type React from "react";
import { useState } from "react";
import { Button, Card, ErrorText, Input, Select } from "./ui";

const LEVEL_CLASS = { normal: "text-success", warning: "text-brand", danger: "text-danger" } as const;

/**
 * Renders a declarative calculator and computes on the device (works offline).
 * The same engine validated the formula and its test cases on the server before publishing.
 */
export function CalculatorForm({ title, definition }: { title: string; definition: CalculatorDefinition }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(definition.inputs.map((i) => [i.key, i.default !== undefined ? String(i.default) : i.type === "boolean" ? "0" : ""])),
  );
  const [results, setResults] = useState<CalculatorResult[] | null>(null);
  const [error, setError] = useState("");

  const compute = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const inputs = Object.fromEntries(
        Object.entries(values).map(([k, v]) => [k, v.trim() === "" ? undefined : Number(v.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))))]),
      );
      setResults(runCalculator(definition, inputs));
    } catch (err) {
      setResults(null);
      setError((err as Error).message);
    }
  };

  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-bold">{title}</h2>
      <form onSubmit={compute} className="space-y-3">
        {definition.inputs.map((i) =>
          i.type === "select" ? (
            <Select key={i.key} label={i.label} value={values[i.key]} onChange={(e) => setValues({ ...values, [i.key]: e.target.value })}>
              <option value="">انتخاب کنید</option>
              {i.options!.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          ) : i.type === "boolean" ? (
            <label key={i.key} className="flex items-center gap-2">
              <input type="checkbox" checked={values[i.key] === "1"} onChange={(e) => setValues({ ...values, [i.key]: e.target.checked ? "1" : "0" })} />
              {i.label}
            </label>
          ) : (
            <Input
              key={i.key}
              label={i.unit ? `${i.label} (${i.unit})` : i.label}
              inputMode="decimal"
              dir="ltr"
              value={values[i.key]}
              onChange={(e) => setValues({ ...values, [i.key]: e.target.value })}
            />
          ),
        )}
        <ErrorText>{error}</ErrorText>
        <Button>محاسبه</Button>
      </form>
      {results && (
        <ul className="space-y-2" aria-live="polite">
          {results.map((r) => (
            <li key={r.key} className="rounded-xl border border-border p-3">
              <p className="text-sm text-muted">{r.label}</p>
              <p className="text-xl font-bold">
                {r.display} {r.unit && <span className="text-sm font-normal">{r.unit}</span>}
              </p>
              {r.band && <p className={LEVEL_CLASS[r.band.level ?? "normal"]}>{r.band.text}</p>}
            </li>
          ))}
        </ul>
      )}
      {definition.note && <p className="text-sm text-muted">{definition.note}</p>}
      {definition.references && definition.references.length > 0 && (
        <ul className="list-inside list-disc text-xs text-muted">
          {definition.references.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">نتیجه ماشین‌حساب جایگزین قضاوت بالینی نیست.</p>
    </Card>
  );
}
