import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { TicketThread } from "@/components/ticket-thread";

async function FromParams({ params }: { params: PageProps<"/support/[id]">["params"] }) {
  const { id } = await params;
  return <TicketThread id={id} base="/support/tickets" />;
}

export default function TicketPage({ params }: PageProps<"/support/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <FromParams params={params} />
    </Suspense>
  );
}
