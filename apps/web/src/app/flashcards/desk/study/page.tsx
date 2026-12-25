import type { Metadata } from "next";
import { StudySession } from "../../study-session";

export const metadata: Metadata = { title: "مطالعه میز" };

export default function DeskStudyPage() {
  return <StudySession />;
}
