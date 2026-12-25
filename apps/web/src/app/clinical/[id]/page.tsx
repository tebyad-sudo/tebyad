import { Suspense } from "react";
import { ArticleView } from "./article-view";

async function ArticleFromParams({ params }: { params: PageProps<"/clinical/[id]">["params"] }) {
  const { id } = await params;
  return <ArticleView id={id} />;
}

export default function ArticlePage({ params }: PageProps<"/clinical/[id]">) {
  return (
    <Suspense fallback={<p className="text-muted">در حال بارگذاری…</p>}>
      <ArticleFromParams params={params} />
    </Suspense>
  );
}
