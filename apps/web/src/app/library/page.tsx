import type { Metadata } from "next";
import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { LibraryView } from "./library-view";

export const metadata: Metadata = { title: "کتابخانه" };

export default function LibraryPage() {
  return (
    <Suspense fallback={<Loading />}>
      <LibraryView />
    </Suspense>
  );
}
