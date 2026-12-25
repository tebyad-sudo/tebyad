import { Logger, type Provider } from '@nestjs/common';
import { openAiUrl } from '../../common/openai-url.js';
import { ENV, type Env } from '../../config/env.js';
import { EMBEDDING_DIMENSIONS } from '../../db/schema/_common.js';

/** OpenAI-compatible `/v1/embeddings` client (e.g. a local bge-m3 server on CPU, architecture row 8). */
export interface EmbeddingProvider {
  embed(texts: string[], opts?: { timeoutMs?: number }): Promise<number[][]>;
}

export class HttpEmbeddingProvider implements EmbeddingProvider {
  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
  ) {}

  async embed(texts: string[], opts: { timeoutMs?: number } = {}): Promise<number[][]> {
    const res = await fetch(openAiUrl(this.baseUrl, 'embeddings'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, input: texts }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
    });
    if (!res.ok) throw new Error(`embedding server returned ${res.status}`);
    const body = (await res.json()) as { data: { embedding: number[]; index: number }[] };
    const out = body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    if (out.length !== texts.length || out.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
      throw new Error(`expected ${texts.length} vectors of ${EMBEDDING_DIMENSIONS} dims`);
    }
    return out;
  }
}

/**
 * Query-time embedder: short timeout (search must stay fast; on failure callers
 * fall back to keyword-only) and a small LRU cache for repeated queries.
 */
export class QueryEmbedder {
  private readonly log = new Logger('QueryEmbedder');
  private readonly cache = new Map<string, number[]>();

  constructor(
    private readonly provider: EmbeddingProvider,
    private readonly maxEntries = 1000,
    private readonly timeoutMs = 2500,
  ) {}

  /** Vector for a normalized query, or null when the embedding server is slow/down. */
  async embedQuery(normalized: string): Promise<number[] | null> {
    const hit = this.cache.get(normalized);
    if (hit) {
      this.cache.delete(normalized);
      this.cache.set(normalized, hit);
      return hit;
    }
    try {
      const [v] = await this.provider.embed([normalized], { timeoutMs: this.timeoutMs });
      this.cache.set(normalized, v!);
      if (this.cache.size > this.maxEntries) this.cache.delete(this.cache.keys().next().value!);
      return v!;
    } catch (err) {
      this.log.warn(`query embedding failed, keyword only: ${String(err)}`);
      return null;
    }
  }
}

export const EMBEDDER = Symbol('EMBEDDER');
export const QUERY_EMBEDDER = Symbol('QUERY_EMBEDDER');

/** `null` when EMBEDDING_URL is not set: search is keyword-only and chunks keep a NULL vector. */
export const embeddingProviders: Provider[] = [
  {
    provide: EMBEDDER,
    inject: [ENV],
    useFactory: (env: Env): EmbeddingProvider | null => (env.EMBEDDING_URL ? new HttpEmbeddingProvider(env.EMBEDDING_URL, env.EMBEDDING_MODEL) : null),
  },
  {
    provide: QUERY_EMBEDDER,
    inject: [EMBEDDER],
    useFactory: (p: EmbeddingProvider | null) => (p ? new QueryEmbedder(p) : null),
  },
];

/** pgvector literal for a parameter: '[0.1,0.2,...]' */
export const toVectorLiteral = (v: number[]) => `[${v.join(',')}]`;

/**
 * Reciprocal Rank Fusion (k = 60): combines ranked lists without having to
 * calibrate scores of different kinds (ts_rank vs cosine distance).
 */
export function rrf<T extends string>(lists: T[][], k = 60): Map<T, number> {
  const scores = new Map<T, number>();
  for (const list of lists) list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + i + 1)));
  return scores;
}
