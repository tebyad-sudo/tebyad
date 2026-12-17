import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { PaymentResult } from "./payment-result";

async function FromSearch({ searchParams }: { searchParams: PageProps<"/payments/result">["searchParams"] }) {
  const { id } = await searchParams;
  return <PaymentResult id={typeof id === "string" ? id : null} />;
}

export default function PaymentResultPage({ searchParams }: PageProps<"/payments/result">) {
  return (
    <Suspense fallback={<Loading />}>
      <FromSearch searchParams={searchParams} />
    </Suspense>
  );
}
