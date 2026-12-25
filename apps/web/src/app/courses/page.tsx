import { redirect } from "next/navigation";

/** Courses now live in the library with every other product kind (ADR-0015). */
export default function CoursesPage() {
  redirect("/library?kind=course");
}
