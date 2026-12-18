import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { TicketThread } from "@/components/ticket-thread";

async function FromParams({ params }: { params: PageProps<"/admin/tickets/[id]">["params"] }) {
  const { id } = await params;
  return <TicketThread id={id} base="/admin/support/tickets" staff />;
}

export default function AdminTicketPage({ params }: PageProps<"/admin/tickets/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <FromParams params={params} />
    </Suspense>
  );
}
