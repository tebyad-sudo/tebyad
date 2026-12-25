import type { Metadata } from "next";
import { CalculatorsHome } from "./calculators-home";

export const metadata: Metadata = { title: "ماشین‌حساب‌های پزشکی" };

export default function CalculatorsPage() {
  return <CalculatorsHome />;
}
