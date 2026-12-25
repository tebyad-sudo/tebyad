"use client";

import { useEffect, type ReactNode, type SyntheticEvent } from "react";

const block = (e: SyntheticEvent) => e.preventDefault();

/**
 * Clinical text is readable but not copyable in the app UI (CLIN-02): no text
 * selection, copy, cut, drag, context menu, Ctrl/⌘+C, A, P, S, and nothing on print.
 * This only raises the bar; screenshots and browser tools cannot be blocked
 * (docs/analysis/01-product-scope.md §5). The real protection is server side:
 * text is served only to users with an active subscription.
 */
export function ProtectedContent({ children, className = "" }: { children: ReactNode; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ["c", "x", "a", "p", "s"].includes(e.key.toLowerCase())) {
        const t = e.target as HTMLElement | null;
        // Search boxes and forms keep normal shortcuts.
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        e.preventDefault();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className={`clinical-protected ${className}`} onCopy={block} onCut={block} onContextMenu={block} onDragStart={block}>
      {children}
    </div>
  );
}
