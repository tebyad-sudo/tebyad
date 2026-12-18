import type { Metadata } from "next";
import { ExamsHome } from "./exams-home";

export const metadata: Metadata = { title: "بانک آزمون" };

export default function ExamsPage() {
  return <ExamsHome />;
}
