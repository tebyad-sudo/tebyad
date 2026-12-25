import type { Metadata } from "next";
import { SupportHome } from "./support-home";

export const metadata: Metadata = { title: "پشتیبانی" };

export default function SupportPage() {
  return <SupportHome />;
}
