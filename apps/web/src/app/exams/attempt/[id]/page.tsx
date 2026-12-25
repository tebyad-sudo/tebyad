import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { AttemptPlayer } from "./attempt-player";

async function FromParams({ params }: { params: PageProps<"/exams/attempt/[id]">["params"] }) {
  const { id } = await params;
  return <AttemptPlayer id={id} />;
}

export default function AttemptPage({ params }: PageProps<"/exams/attempt/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <FromParams params={params} />
    </Suspense>
  );
}
