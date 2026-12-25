import type { Metadata } from "next";
import { PlansList } from "./plans-list";

export const metadata: Metadata = { title: "اشتراک" };

export default function PlansPage() {
  return <PlansList />;
}
