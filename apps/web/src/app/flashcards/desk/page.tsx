import type { Metadata } from "next";
import { DeskView } from "./desk-view";

export const metadata: Metadata = { title: "میز مطالعه" };

export default function DeskPage() {
  return <DeskView />;
}
