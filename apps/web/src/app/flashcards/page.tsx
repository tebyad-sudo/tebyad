import type { Metadata } from "next";
import { DeckList } from "./deck-list";

export const metadata: Metadata = { title: "فلش‌کارت" };

export default function FlashcardsPage() {
  return <DeckList />;
}
