"use client";

import { useEffect, useRef } from "react";
import { isolateLatinLines, removeIsolation } from "@tebyad/shared";

const TOOLS = [
  { command: "bold", label: "پررنگ", face: "B", className: "font-bold" },
  { command: "italic", label: "کج", face: "I", className: "italic" },
  { command: "insertUnorderedList", label: "فهرست نقطه‌ای", face: "•", className: "" },
  { command: "insertOrderedList", label: "فهرست شماره‌دار", face: "۱.", className: "" },
  { command: "undo", label: "برگرداندن", face: "↶", className: "" },
] as const;

/**
 * Edits text as readers see it, so nobody has to touch HTML; pictures, tables and
 * formulas already in the text stay. The API sanitizes whatever is saved.
 * Uncontrolled: `initial` is read once, give a new `key` to load another text.
 */
export function RichEditor({ label, initial, onChange, small = false }: { label: string; initial: string; onChange: (html: string) => void; small?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(initial);

  useEffect(() => {
    if (box.current) box.current.innerHTML = isolateLatinLines(first.current);
  }, []);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1">
        <span className="me-auto text-sm text-muted">{label}</span>
        {!small &&
          TOOLS.map((t) => (
            <button
              key={t.command}
              type="button"
              title={t.label}
              aria-label={t.label}
              className={`h-8 min-w-8 rounded-lg border border-border px-2 text-sm ${t.className}`}
              // Keep the selection in the text while the button is pressed.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                document.execCommand(t.command);
                if (box.current) onChange(removeIsolation(box.current.innerHTML));
              }}
            >
              {t.face}
            </button>
          ))}
      </div>
      <div
        ref={box}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        onInput={(e) => onChange(removeIsolation(e.currentTarget.innerHTML))}
        className={`prose-fa w-full overflow-auto rounded-xl border border-border bg-background px-3 py-2.5 outline-none focus:border-brand ${small ? "min-h-11" : "max-h-96 min-h-24"}`}
      />
    </div>
  );
}
