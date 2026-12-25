import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { StudySession } from "../study-session";

async function FromParams({ params }: { params: PageProps<"/flashcards/[deckId]">["params"] }) {
  const { deckId } = await params;
  return <StudySession deckId={deckId} />;
}

export default function StudyPage({ params }: PageProps<"/flashcards/[deckId]">) {
  return (
    <Suspense fallback={<Loading />}>
      <FromParams params={params} />
    </Suspense>
  );
}
