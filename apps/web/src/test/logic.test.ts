import { describe, expect, it } from "vitest";
import { difficultyFromPercent } from "@/app/exams/attempt/[id]/question-header";
import { ITEMS } from "@/components/app-nav";
import { LIBRARY_TABS, openHref, saleCountdown } from "@/lib/catalog";
import { formatNumber, formatTomanFromRial } from "@/lib/format";

describe("format", () => {
  it("shows Persian digits and converts Rial to Toman", () => {
    expect(formatNumber(1234)).toBe("۱٬۲۳۴");
    expect(formatTomanFromRial("2500000")).toBe("۲۵۰٬۰۰۰ تومان");
    // big amounts stay exact (bigint)
    expect(formatTomanFromRial("123456789012345670")).toBe("۱۲٬۳۴۵٬۶۷۸٬۹۰۱٬۲۳۴٬۵۶۷ تومان");
  });
});

describe("catalog", () => {
  it("opens courses and channels in the player, decks in flashcards, books and podcasts on their page", () => {
    expect(openHref({ kind: "course", slug: "a", id: "1" })).toBe("/courses/a");
    expect(openHref({ kind: "channel", slug: "b", id: "2" })).toBe("/courses/b");
    expect(openHref({ kind: "flashcard_deck", slug: "c", id: "3" })).toBe("/flashcards");
    expect(openHref({ kind: "book", slug: "d", id: "4" })).toBeNull();
    expect(LIBRARY_TABS.map((t) => t.kind)).toEqual(["course", "channel", "podcast", "book", "flashcard_deck"]);
  });

  it("sale countdown in days, then hours, then ended", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(saleCountdown("2026-01-04T01:00:00Z", now)).toBe("۳ روز دیگر");
    expect(saleCountdown("2026-01-01T05:30:00Z", now)).toBe("۵ ساعت دیگر");
    expect(saleCountdown("2026-01-01T00:10:00Z", now)).toBe("۱ ساعت دیگر");
    expect(saleCountdown("2025-12-31T00:00:00Z", now)).toBe("تمام شد");
  });
});

describe("navigation (reference spec §7.2)", () => {
  it("five items, clinical assistant in the centre, in the spec's order", () => {
    expect(ITEMS.map((i) => i.href)).toEqual(["/flashcards", "/exams", "/", "/library", "/desk"]);
    expect(ITEMS.findIndex((i) => "center" in i && i.center)).toBe(2);
  });
});

describe("question difficulty from earlier users (reference spec §5.4)", () => {
  it("fewer correct answers means harder", () => {
    expect(difficultyFromPercent(95)).toBe(1);
    expect(difficultyFromPercent(65)).toBe(2);
    expect(difficultyFromPercent(50)).toBe(3);
    expect(difficultyFromPercent(25)).toBe(4);
    expect(difficultyFromPercent(5)).toBe(5);
  });
});
