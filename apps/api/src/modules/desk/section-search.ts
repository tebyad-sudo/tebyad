import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { normalizePersian } from '@tebyad/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { InjectDb, type Db } from '../../db/database.module.js';
import { products } from '../../db/schema/index.js';

type Product = typeof products.$inferSelect;
import { Public } from '../auth/auth.guard.js';
import { productCard } from '../catalog/catalog.service.js';

/**
 * In-section search (reference spec §5.2 "each section searches only its own content";
 * §7.2 a search bar on top of the flashcard, video and library pages). Matches title,
 * summary and description after Persian normalization. The published catalogue is small
 * (thousands at most), so it is read once a minute and filtered in memory.
 */
const KINDS = { library: ['course', 'channel', 'podcast', 'book'], courses: ['course', 'channel'], flashcards: ['flashcard_deck'] } as const;
const schema = z.object({ section: z.enum(['library', 'courses', 'flashcards']), q: z.string().trim().min(2).max(100) });
const CACHE_MS = 60_000;

@Injectable()
export class SectionSearchService {
  private cache: { at: number; rows: { p: Product; text: string }[] } | null = null;

  constructor(@InjectDb() private readonly db: Db) {}

  private async all() {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.rows;
    const rows = await this.db
      .select()
      .from(products)
      .where(and(eq(products.isPublished, true), isNull(products.deletedAt), inArray(products.kind, [...KINDS.library, ...KINDS.flashcards])));
    this.cache = { at: Date.now(), rows: rows.map((p) => ({ p, text: normalizePersian(`${p.title} ${p.summary ?? ''} ${p.description ?? ''}`) })) };
    return this.cache.rows;
  }

  async search(section: keyof typeof KINDS, q: string) {
    const words = normalizePersian(q).split(/\s+/).filter(Boolean);
    const kinds = KINDS[section] as readonly string[];
    const hits = (await this.all()).filter((r) => kinds.includes(r.p.kind) && words.every((w) => r.text.includes(w)));
    // Title matches first (reference spec: keyword in the title ranks higher), then the panel order.
    const inTitle = (p: Product) => words.every((w) => normalizePersian(p.title).includes(w));
    hits.sort((a, b) => Number(inTitle(b.p)) - Number(inTitle(a.p)) || a.p.sortOrder - b.p.sortOrder);
    return hits.slice(0, 50).map((r) => productCard(r.p));
  }
}

@Controller('section-search')
export class SectionSearchController {
  constructor(private readonly svc: SectionSearchService) {}

  @Public()
  @Get()
  search(@Query({ schema }) q: z.infer<typeof schema>) {
    return this.svc.search(q.section, q.q);
  }
}
