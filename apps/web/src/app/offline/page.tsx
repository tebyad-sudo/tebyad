import type { Metadata } from "next";
import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { OfflineLibrary } from "./offline-library";

export const metadata: Metadata = { title: "کتابخانه آفلاین" };

/**
 * Offline clinical library (TASK-003). Static shell precached by /sw.js; all data
 * comes from IndexedDB, so this page works with no network at all.
 */
export default function OfflinePage() {
  return (
    <Suspense fallback={<Loading />}>
      <OfflineLibrary />
    </Suspense>
  );
}
