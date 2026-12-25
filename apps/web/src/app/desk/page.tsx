import type { Metadata } from "next";
import { StudyDesk } from "./study-desk";

export const metadata: Metadata = { title: "میز مطالعه" };

export default function DeskPage() {
  return <StudyDesk />;
}
