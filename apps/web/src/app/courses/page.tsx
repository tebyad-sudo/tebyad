import type { Metadata } from "next";
import { CourseList } from "./course-list";

export const metadata: Metadata = { title: "دوره‌ها" };

export default function CoursesPage() {
  return <CourseList />;
}
