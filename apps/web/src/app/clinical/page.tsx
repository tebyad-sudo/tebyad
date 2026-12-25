import type { Metadata } from "next";
import { ClinicalBrowser } from "./clinical-browser";

export const metadata: Metadata = { title: "دستیار بالینی" };

export default function ClinicalPage() {
  return <ClinicalBrowser />;
}
