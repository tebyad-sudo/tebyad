import type { Metadata } from "next";
import { AssistantChat } from "./assistant-chat";

export const metadata: Metadata = { title: "دستیار هوشمند" };

export default function AssistantPage() {
  return <AssistantChat />;
}
