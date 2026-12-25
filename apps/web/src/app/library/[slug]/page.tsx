import { Suspense } from "react";
import { Loading } from "@/components/ui";
import { ProductView } from "./product-view";

async function FromParams({ params }: { params: PageProps<"/library/[slug]">["params"] }) {
  const { slug } = await params;
  return <ProductView slug={slug} />;
}

export default function ProductPage({ params }: PageProps<"/library/[slug]">) {
  return (
    <Suspense fallback={<Loading />}>
      <FromParams params={params} />
    </Suspense>
  );
}
