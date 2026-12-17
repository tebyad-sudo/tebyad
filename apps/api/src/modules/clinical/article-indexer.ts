import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { EMBEDDING_DIMENSIONS } from '../../db/schema/_common.js';
import { articleChunks, clinicalArticles } from '../../db/schema/index.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import { htmlToText, type ArticleSection } from './search-text.js';

export interface Chunk {
  heading: string | null;
  content: string;
}

/**
 * Splits an article into RAG chunks (finding 3: many vectors per article).
 * Each chunk stays inside one section and is at most `maxChars` long, split on
 * paragraph/sentence boundaries so a citation points to a readable passage.
 */
export function chunkArticle(title: string, sections: ArticleSection[], maxChars = 1200): Chunk[] {
  const chunks: Chunk[] = [];
  for (const s of sections) {
    const text = htmlToText(s.html.replace(/<\/(p|li|h\d|tr|div)>/gi, '\n')).replace(/[ \t]+/g, ' ');
    const paragraphs = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    let buf = '';
    const flush = () => {
      if (buf.trim()) chunks.push({ heading: s.heading || null, content: `${title} — ${s.heading}\n${buf.trim()}` });
      buf = '';
    };
    for (const p of paragraphs) {
      if (p.length > maxChars) {
        flush();
        for (const sentence of p.split(/(?<=[.!?؟])\s+/)) {
          if ((buf + ' ' + sentence).length > maxChars) flush();
          buf += (buf ? ' ' : '') + sentence;
        }
        continue;
      }
      if ((buf + '\n' + p).length > maxChars) flush();
      buf += (buf ? '\n' : '') + p;
    }
    flush();
  }
  return chunks;
}

/** OpenAI-compatible `/v1/embeddings` client (e.g. a local bge-m3 server on CPU). */
export interface EmbeddingProvider {
  embed(texts: string[]): Promise<number[][]>;
}

export class HttpEmbeddingProvider implements EmbeddingProvider {
  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, input: texts }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`embedding server returned ${res.status}`);
    const body = (await res.json()) as { data: { embedding: number[]; index: number }[] };
    const out = body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    if (out.some((v) => v.length !== EMBEDDING_DIMENSIONS)) throw new Error(`expected ${EMBEDDING_DIMENSIONS}-dim vectors`);
    return out;
  }
}

/** Rebuilds the chunks (and vectors, when an embedding server is configured) of one article. */
@Injectable()
export class ArticleIndexer implements OnModuleInit {
  private readonly logger = new Logger(ArticleIndexer.name);
  private readonly embedder: EmbeddingProvider | null;

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    @Inject(ENV) env: Env,
  ) {
    this.embedder = env.EMBEDDING_URL ? new HttpEmbeddingProvider(env.EMBEDDING_URL, env.EMBEDDING_MODEL) : null;
  }

  onModuleInit() {
    this.jobs.handle(QUEUES.articleReindex, async (data) => {
      await this.reindex(String(data.articleId));
    });
  }

  async reindex(articleId: string): Promise<number> {
    const [a] = await this.db.select().from(clinicalArticles).where(eq(clinicalArticles.id, articleId)).limit(1);
    if (!a) return 0;
    const chunks = chunkArticle(a.title, a.sections as ArticleSection[]);
    let vectors: (number[] | null)[] = chunks.map(() => null);
    if (this.embedder && chunks.length > 0) {
      try {
        vectors = [];
        for (let i = 0; i < chunks.length; i += 32) {
          vectors.push(...(await this.embedder.embed(chunks.slice(i, i + 32).map((c) => c.content))));
        }
      } catch (err) {
        // Keyword search keeps working; the job is retried by pg-boss.
        this.logger.warn(`embedding failed for ${articleId}: ${String(err)}`);
        throw err;
      }
    }
    await this.db.transaction(async (tx) => {
      await tx.delete(articleChunks).where(eq(articleChunks.articleId, articleId));
      if (chunks.length > 0) {
        await tx.insert(articleChunks).values(
          chunks.map((c, i) => ({
            articleId,
            articleVersion: a.version,
            chunkIndex: i,
            heading: c.heading,
            content: c.content,
            embedding: vectors[i] ?? null,
          })),
        );
      }
    });
    return chunks.length;
  }
}
