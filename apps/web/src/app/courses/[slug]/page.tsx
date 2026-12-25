import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { CourseView } from "./course-view";

async function FromParams({ params }: { params: PageProps<"/courses/[slug]">["params"] }) {
  const { slug } = await params;
  return <CourseView slug={slug} />;
}

export default function CoursePage({ params }: PageProps<"/courses/[slug]">) {
  return (
    <Suspense fallback={<Loading />}>
      <FromParams params={params} />
    </Suspense>
  );
}
