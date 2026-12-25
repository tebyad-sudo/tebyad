/**
 * Imports the previous system's export (one .xlsx per Mongo collection) into the new model.
 *
 * Stages, all idempotent (re-running updates rows instead of duplicating them):
 *   1. stage     every row of every collection -> legacy_records (secrets dropped)
 *   2. content   plans, clinical orders/drugs/approaches, flashcard decks and cards,
 *                video courses and Tebtube channels, discount codes (inactive), failed searches
 *   3. people    customers -> legacy_users; purchases and payments -> legacy_purchases
 *                with the new item they grant (deck, course, subscription period)
 *   4. apply     for users that already exist in the new system (normally none before launch);
 *                everybody else gets their purchases at first OTP login (LegacyApplier).
 *
 * The report holds counts only, never names or mobiles, so it can be shared.
 * Rules: docs/engineering/legacy-import.md. Real exports never enter git (DEC-061).
 */
import { normalizePersian } from '@tebyad/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { sanitizePlain, sanitizeRichHtml } from '../common/sanitize.js';
import type { Db } from '../db/database.module.js';
import * as s from '../db/schema/index.js';
import { chunkArticle } from '../modules/clinical/article-indexer.js';
import { buildSearchColumns, type ArticleSection } from '../modules/clinical/search-text.js';
import { LEGACY_COLLECTIONS, readCollection, type LegacyRow, type LoadedCollection } from './export-reader.js';
import {
  cardHtml,
  cleanText,
  durationSeconds,
  legacyDate,
  legacyId,
  legacyIdList,
  legacyMediaPath,
  legacyMediaUrl,
  legacyMobile,
  legacyStorageKey,
  legacyToman,
  ORDER_CATEGORIES,
  ORDER_GROUPS,
  orderCategoryCode,
  orderSections,
  planCode,
  splitName,
} from './mapping.js';
import { LegacyApplier } from './applier.js';

export interface ImportReport {
  startedAt: string;
  finishedAt?: string;
  batchId?: string;
  collections: Record<string, { file: string; rows: number } | { missing: true }>;
  content: Record<string, number>;
  people: Record<string, number>;
  warnings: string[];
  /** Old-server files referenced by the imported content, by kind (to transfer with legacy-media). */
  media: { images: number; videos: number; audio: number; pdf: number };
}

type Collections = Record<string, LegacyRow[]>;
const CHUNK = 1000;

function chunks<T>(arr: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Mongo ObjectId starts with its creation time in seconds. */
export function objectIdTime(id: string): Date {
  return new Date(parseInt(id.slice(0, 8), 16) * 1000);
}

export class LegacyImporter {
  private readonly report: ImportReport;
  private readonly idMap = new Map<string, string>();
  private readonly media = new Set<string>();
  private batchId = '';
  /** One clock for the whole run, so "still active" means the same everywhere. */
  private readonly now: Date;

  constructor(
    private readonly db: Db,
    private readonly opts: { dir: string; now?: Date; log?: (msg: string) => void },
  ) {
    this.now = opts.now ?? new Date();
    this.report = { startedAt: new Date().toISOString(), collections: {}, content: {}, people: {}, warnings: [], media: { images: 0, videos: 0, audio: 0, pdf: 0 } };
  }

  private log(msg: string) {
    this.opts.log?.(msg);
  }


  async run(): Promise<ImportReport> {
    const loaded: LoadedCollection[] = [];
    for (const name of Object.keys(LEGACY_COLLECTIONS)) {
      const c = await readCollection(this.opts.dir, name);
      if (!c) {
        this.report.collections[name] = { missing: true };
        continue;
      }
      this.report.collections[name] = { file: c.fileName, rows: c.rows.length };
      loaded.push(c);
      this.log(`read ${name}: ${c.rows.length}`);
    }
    if (!loaded.some((c) => c.name === 'customers')) this.report.warnings.push('customers.xlsx missing: no users imported');
    const data: Collections = Object.fromEntries(loaded.map((c) => [c.name, c.rows]));

    await this.stage(loaded);
    await this.loadIdMap();
    await this.plans(data);
    await this.clinical(data);
    await this.flashcards(data);
    await this.videoCourses(data);
    await this.tebtube(data);
    await this.discountCodes(data);
    await this.failedSearches(data);
    await this.people(data);
    await this.applyExisting();

    for (const p of this.media) {
      const ext = p.split('.').pop()?.toLowerCase() ?? '';
      if (['mp4', 'mov', 'mkv', 'm4v'].includes(ext)) this.report.media.videos++;
      else if (['mp3', 'm4a', 'aac', 'ogg', 'wav'].includes(ext)) this.report.media.audio++;
      else if (ext === 'pdf') this.report.media.pdf++;
      else this.report.media.images++;
    }
    await this.db.update(s.legacyImportBatches).set({ status: 'validated', report: this.report }).where(eq(s.legacyImportBatches.id, this.batchId));
    this.report.finishedAt = new Date().toISOString();
    return this.report;
  }

  /** Every referenced old-server file, for the media transfer script. */
  mediaPaths(): string[] {
    return [...this.media].sort();
  }

  // ---------------------------------------------------------------- stage

  private async stage(loaded: LoadedCollection[]) {
    const totalRows = loaded.reduce((n, c) => n + c.rows.length, 0);
    const [batch] = await this.db
      .insert(s.legacyImportBatches)
      .values({
        fileName: `export:${loaded.length} collections`,
        fileSha256: loaded.map((c) => `${c.name}:${c.sha256}`).join(',').slice(0, 4000),
        rowCount: totalRows,
      })
      .returning({ id: s.legacyImportBatches.id });
    this.batchId = batch!.id;
    this.report.batchId = this.batchId;
    for (const c of loaded) {
      for (const part of chunks(c.rows)) {
        await this.db
          .insert(s.legacyRecords)
          .values(part.map((r) => ({ batchId: this.batchId, collection: c.name, legacyId: String(r._id), data: r })))
          .onConflictDoUpdate({
            target: [s.legacyRecords.collection, s.legacyRecords.legacyId],
            set: { data: sql`excluded.data`, batchId: sql`excluded.batch_id` },
          });
      }
    }
    this.report.content.stagedRecords = totalRows;
  }

  private async loadIdMap() {
    const rows = await this.db.select().from(s.legacyIdMap);
    for (const r of rows) this.idMap.set(`${r.collection}:${r.legacyId}:${r.entity}`, r.entityId);
  }

  private mapped(collection: string, id: string, entity: string) {
    return this.idMap.get(`${collection}:${id}:${entity}`);
  }

  private async remember(collection: string, id: string, entity: string, entityId: string) {
    this.idMap.set(`${collection}:${id}:${entity}`, entityId);
    await this.db.insert(s.legacyIdMap).values({ collection, legacyId: id, entity, entityId }).onConflictDoUpdate({
      target: [s.legacyIdMap.collection, s.legacyIdMap.legacyId, s.legacyIdMap.entity],
      set: { entityId },
    });
  }

  private count(key: string, n = 1) {
    this.report.content[key] = (this.report.content[key] ?? 0) + n;
  }

  // ---------------------------------------------------------------- plans

  private async plans(data: Collections) {
    for (const [i, m] of (data.memberships ?? []).entries()) {
      const days = Number(m.Day);
      if (!Number.isInteger(days) || days <= 0) continue;
      const list = legacyToman(m.Price);
      const sale = legacyToman(m.Discount);
      // "Discount" holds the discounted selling price, not the discount amount.
      const price = sale && sale > 0n && (!list || sale < list) ? sale : list;
      if (price === null) continue;
      const title = sanitizePlain(String(m.Name ?? `اشتراک ${days} روزه`)).replace(/\u2B50\uFE0F?/gu, '').replace(/\s+/g, ' ').trim();
      const [plan] = await this.db
        .insert(s.subscriptionPlans)
        // Kept for history and imported periods, not for sale: the new plans have their own prices.
        .values({ code: planCode(days), title, durationDays: days, sortOrder: i + 1, isActive: false })
        .onConflictDoUpdate({ target: s.subscriptionPlans.code, set: { title, durationDays: days } })
        .returning({ id: s.subscriptionPlans.id });
      const [current] = await this.db
        .select({ priceRial: s.planPrices.priceRial })
        .from(s.planPrices)
        .where(and(eq(s.planPrices.planId, plan!.id), isNull(s.planPrices.validTo)));
      if (!current || current.priceRial !== price) {
        await this.db.update(s.planPrices).set({ validTo: this.now }).where(and(eq(s.planPrices.planId, plan!.id), isNull(s.planPrices.validTo)));
        await this.db.insert(s.planPrices).values({ planId: plan!.id, priceRial: price, validFrom: this.now });
      }
      await this.remember('memberships', String(m._id), 'subscription_plan', plan!.id);
      this.count('plans');
    }
  }

  // ---------------------------------------------------------------- clinical

  private async category(slug: string, title: string, parentId: string | null, sortOrder: number) {
    const [row] = await this.db
      .insert(s.clinicalCategories)
      .values({ slug, title, parentId, sortOrder })
      .onConflictDoUpdate({ target: s.clinicalCategories.slug, set: { title, parentId, sortOrder } })
      .returning({ id: s.clinicalCategories.id });
    return row!.id;
  }

  private async clinical(data: Collections) {
    const orders = data.orders ?? [];
    if (orders.length === 0) return;
    const groupIds: Record<string, string> = {};
    for (const [key, g] of Object.entries(ORDER_GROUPS)) groupIds[key] = await this.category(g.slug, g.title, null, g.sortOrder);
    const catIds: Record<string, string> = {};
    let order = 0;
    for (const [code, c] of Object.entries(ORDER_CATEGORIES)) {
      // Drugs and approaches are their own top group; the order specialties sit under «اوردرها».
      catIds[code] = c.group === 'orders' ? await this.category(`orders-${code.toLowerCase()}`, c.title, groupIds.orders!, ++order) : groupIds[c.group]!;
    }
    catIds.OTHER = await this.category('orders-other', 'سایر', groupIds.orders!, 99);

    for (const o of orders) {
      const code = orderCategoryCode(o.Category);
      const group = ORDER_CATEGORIES[code]?.group ?? 'orders';
      const title = sanitizePlain(String(o.Title_Fa ?? '')).trim();
      if (!title) {
        this.count('clinicalSkippedNoTitle');
        continue;
      }
      const sections: ArticleSection[] = orderSections(o, group, this.media).map((sec) => ({ heading: sec.heading, html: sanitizeRichHtml(sec.html) }));
      if (sections.length === 0) {
        this.count('clinicalSkippedEmpty');
        continue;
      }
      const summary = cleanText(o.Title_En) ? sanitizePlain(String(o.Title_En)) : null;
      // Old keyword field (spelling variants users type) stays searchable but is not shown.
      const keywords = (cleanText(o.Keyword) ?? '').split(/[،,؛;\n]+/).map((k) => sanitizePlain(k).trim()).filter(Boolean);
      const search = { keywords, ...buildSearchColumns(title, summary, sections, keywords) };
      const id = String(o._id);
      const existing = this.mapped('orders', id, 'clinical_article');
      let articleId: string;
      let version = 1;
      if (existing) {
        const [cur] = await this.db.select().from(s.clinicalArticles).where(eq(s.clinicalArticles.id, existing));
        if (cur && JSON.stringify(cur.sections) === JSON.stringify(sections) && cur.title === title && cur.summary === summary && JSON.stringify(cur.keywords) === JSON.stringify(keywords)) {
          this.count('clinicalUnchanged');
          continue;
        }
        version = (cur?.version ?? 0) + 1;
        await this.db
          .update(s.clinicalArticles)
          .set({ categoryId: catIds[code]!, title, summary, sections, version, ...search, updatedAt: this.now })
          .where(eq(s.clinicalArticles.id, existing));
        articleId = existing;
        this.count('clinicalUpdated');
      } else {
        const created = objectIdTime(id);
        const [row] = await this.db
          .insert(s.clinicalArticles)
          .values({ categoryId: catIds[code]!, title, summary, sections, status: 'published', publishedAt: created, createdAt: created, ...search })
          .returning({ id: s.clinicalArticles.id });
        articleId = row!.id;
        await this.remember('orders', id, 'clinical_article', articleId);
        this.count('clinicalArticles');
      }
      await this.db.insert(s.clinicalArticleRevisions).values({ articleId, version, title, summary, sections, changeNote: 'legacy import' }).onConflictDoNothing();
      // Chunks for the assistant (keyword part works at once; vectors are added by the reindex job when embedding is on).
      const parts = chunkArticle(title, sections);
      await this.db.delete(s.articleChunks).where(eq(s.articleChunks.articleId, articleId));
      if (parts.length) {
        await this.db.insert(s.articleChunks).values(parts.map((p, i) => ({ articleId, articleVersion: version, chunkIndex: i, heading: p.heading, content: p.content })));
      }
    }
  }

  // ---------------------------------------------------------------- flashcards

  private async flashcards(data: Collections) {
    const decks = data.courses ?? [];
    const deckIds = new Map<string, string>();
    const sorted = [...decks].sort((a, b) => String(a.date ?? a._id).localeCompare(String(b.date ?? b._id)));
    for (const [i, d] of sorted.entries()) {
      const id = String(d._id);
      const title = sanitizePlain(String(d.Name ?? '')).trim() || 'بسته فلش‌کارت';
      const description = cleanText(d.Disc) ? sanitizeRichHtml(String(d.Disc)) : null;
      const cover = legacyMediaPath(d.Pic ?? d.PicUrl);
      if (cover) this.media.add(cover);
      const product = { title, description, coverPath: cover ? legacyMediaUrl(cover) : null, sortOrder: i, isPublished: true, updatedAt: this.now };
      let deckId = this.mapped('courses', id, 'flashcard_deck');
      if (deckId) {
        await this.db.update(s.products).set(product).where(eq(s.products.id, deckId));
        await this.db.update(s.flashcardDecks).set({ importedAt: this.now }).where(eq(s.flashcardDecks.id, deckId));
      } else {
        const [row] = await this.db
          .insert(s.products)
          .values({ ...product, kind: 'flashcard_deck', slug: `fc-${id.slice(-8)}`, accessMode: 'subscription' })
          .onConflictDoUpdate({ target: s.products.slug, set: product })
          .returning({ id: s.products.id });
        deckId = row!.id;
        await this.db.insert(s.flashcardDecks).values({ id: deckId, sourceFileName: 'legacy', importedAt: this.now }).onConflictDoNothing();
        await this.remember('courses', id, 'flashcard_deck', deckId);
      }
      deckIds.set(id, deckId);
      this.count('flashcardDecks');
    }

    // Shelves (categories): a deck can be on several.
    for (const [i, c] of (data.categories ?? []).entries()) {
      const id = String(c._id);
      const title = sanitizePlain(String(c.CategoryName ?? '')).trim();
      if (!title) continue;
      const cover = legacyMediaPath(c.Pic);
      if (cover) this.media.add(cover);
      let groupId = this.mapped('categories', id, 'flashcard_deck_group');
      const values = { title, coverPath: cover ? legacyMediaUrl(cover) : null, sortOrder: i };
      if (groupId) await this.db.update(s.flashcardDeckGroups).set(values).where(eq(s.flashcardDeckGroups.id, groupId));
      else {
        const [row] = await this.db.insert(s.flashcardDeckGroups).values(values).returning({ id: s.flashcardDeckGroups.id });
        groupId = row!.id;
        await this.remember('categories', id, 'flashcard_deck_group', groupId);
      }
      await this.db.delete(s.flashcardDeckGroupItems).where(eq(s.flashcardDeckGroupItems.groupId, groupId));
      const items = legacyIdList(c.Course)
        .map((lid, pos) => ({ groupId: groupId!, deckId: deckIds.get(lid) ?? '', sortOrder: pos }))
        .filter((x) => x.deckId);
      if (items.length) await this.db.insert(s.flashcardDeckGroupItems).values(items).onConflictDoNothing();
      this.count('flashcardGroups');
    }
    const grouped = new Set((data.categories ?? []).flatMap((c) => legacyIdList(c.Course)));
    const ungrouped = [...deckIds.keys()].filter((k) => !grouped.has(k)).length;
    if (ungrouped) this.report.warnings.push(`${ungrouped} flashcard decks are on no shelf (category); they are listed under «سایر».`);

    // Cards, in their original order (ObjectId order = creation order).
    const byDeck = new Map<string, LegacyRow[]>();
    let orphans = 0;
    for (const c of data.contents ?? []) {
      const lid = String(c.Course ?? '').replace(/"/g, '');
      if (!deckIds.has(lid)) {
        orphans++;
        continue;
      }
      (byDeck.get(lid) ?? byDeck.set(lid, []).get(lid)!).push(c);
    }
    if (orphans) this.report.warnings.push(`${orphans} cards belong to decks that are not in the export; skipped.`);
    for (const [lid, cards] of byDeck) {
      const deckId = deckIds.get(lid)!;
      cards.sort((a, b) => String(a._id).localeCompare(String(b._id)));
      const rows = [];
      for (const [i, c] of cards.entries()) {
        const front = sanitizeRichHtml(cardHtml(c.Question, c.PicQuestion, this.media));
        const back = sanitizeRichHtml(cardHtml(c.Answer, c.PicAnswer, this.media));
        if (!front && !back) {
          this.count('flashcardsSkippedEmpty');
          continue;
        }
        rows.push({
          deckId,
          ankiGuid: `legacy:${c._id}`,
          frontHtml: front || '—',
          backHtml: back || '—',
          chapter: cleanText(c.Chapter)?.slice(0, 200) ?? null,
          sortOrder: i,
        });
      }
      for (const part of chunks(rows)) {
        await this.db
          .insert(s.flashcards)
          .values(part)
          .onConflictDoUpdate({
            target: [s.flashcards.deckId, s.flashcards.ankiGuid],
            set: { frontHtml: sql`excluded.front_html`, backHtml: sql`excluded.back_html`, chapter: sql`excluded.chapter`, sortOrder: sql`excluded.sort_order`, updatedAt: this.now },
          });
      }
      await this.db
        .update(s.flashcardDecks)
        .set({ cardCount: sql`(SELECT count(*)::int FROM flashcards WHERE deck_id = ${deckId})` })
        .where(eq(s.flashcardDecks.id, deckId));
      this.count('flashcards', rows.length);
    }
  }

  // ---------------------------------------------------------------- videos

  private async upsertCourse(collection: string, id: string, v: { slug: string; title: string; description: string | null; priceRial: bigint | null; cover: string | null }) {
    // A priced legacy course stays sellable on its own and is also covered by the subscription.
    const values = {
      kind: collection === 'chvideos' ? ('channel' as const) : ('course' as const),
      slug: v.slug,
      title: v.title,
      description: v.description,
      priceRial: v.priceRial,
      accessMode: v.priceRial === null ? ('subscription' as const) : ('subscription_or_purchase' as const),
      coverPath: v.cover ? legacyMediaUrl(v.cover) : null,
      updatedAt: this.now,
    };
    let courseId = this.mapped(collection, id, 'course');
    if (courseId) await this.db.update(s.products).set(values).where(eq(s.products.id, courseId));
    else {
      // Unpublished until the video files are transferred and transcoded (legacy-media).
      const [row] = await this.db
        .insert(s.products)
        .values({ ...values, isPublished: false })
        .onConflictDoUpdate({ target: s.products.slug, set: values })
        .returning({ id: s.products.id });
      courseId = row!.id;
      await this.db.insert(s.courses).values({ id: courseId }).onConflictDoNothing();
      await this.remember(collection, id, 'course', courseId);
    }
    let [chapter] = await this.db.select({ id: s.courseChapters.id }).from(s.courseChapters).where(eq(s.courseChapters.courseId, courseId)).limit(1);
    if (!chapter) [chapter] = await this.db.insert(s.courseChapters).values({ courseId, title: 'جلسات', sortOrder: 0 }).returning({ id: s.courseChapters.id });
    return { courseId, chapterId: chapter!.id };
  }

  private async upsertEpisodes(collection: string, chapterId: string, episodes: LegacyRow[], timeField: string) {
    episodes.sort((a, b) => String(a._id).localeCompare(String(b._id)));
    for (const [i, e] of episodes.entries()) {
      const id = String(e._id);
      const video = legacyMediaPath(e.Video ?? e.VideoUrl);
      if (video) this.media.add(video);
      const pic = legacyMediaPath(e.Pic ?? e.PicUrl);
      if (pic) this.media.add(pic);
      const values = {
        chapterId,
        title: sanitizePlain(String(e.Title ?? '')).trim().slice(0, 300) || `قسمت ${i + 1}`,
        description: cleanText(e.Disc) ? sanitizePlain(String(e.Disc)) : null,
        durationSeconds: durationSeconds(e[timeField]),
        sourcePath: video ? legacyStorageKey(video) : null,
        isFreePreview: e.IsDemo === true || e.IsDemo === 'true',
        sortOrder: i,
      };
      const videoId = this.mapped(collection, id, 'course_video');
      if (videoId) {
        // Keep status/HLS of videos that were already transferred and transcoded.
        await this.db.update(s.courseVideos).set({ ...values, updatedAt: this.now }).where(eq(s.courseVideos.id, videoId));
      } else {
        const [row] = await this.db.insert(s.courseVideos).values({ ...values, status: 'awaiting_source' }).returning({ id: s.courseVideos.id });
        await this.remember(collection, id, 'course_video', row!.id);
      }
      this.count('videos');
    }
  }

  private async videoCourses(data: Collections) {
    const episodes = this.groupBy(data.epvideocourses ?? [], 'ChannelId');
    for (const c of data.chvideocourses ?? []) {
      const id = String(c._id);
      const cover = legacyMediaPath(c.Pic);
      if (cover) this.media.add(cover);
      const list = legacyToman(c.Price);
      const sale = legacyToman(c.Discount);
      const { chapterId } = await this.upsertCourse('chvideocourses', id, {
        slug: `vc-${id.slice(-8)}`,
        title: sanitizePlain(String(c.Title ?? '')).trim() || 'دوره ویدیویی',
        description: cleanText(c.Disc) ? sanitizeRichHtml(String(c.Disc)) : null,
        priceRial: sale && sale > 0n ? sale : list,
        cover,
      });
      await this.upsertEpisodes('epvideocourses', chapterId, episodes.get(id) ?? [], 'Time');
      episodes.delete(id);
      this.count('videoCourses');
    }
    if (episodes.size) this.report.warnings.push(`${[...episodes.values()].flat().length} video-course episodes belong to ${episodes.size} course(s) missing from chvideocourses; skipped.`);
  }

  /** «طب‌تیوب» channels (chvideos + epvideos): one course per channel. */
  private async tebtube(data: Collections) {
    const episodes = this.groupBy(data.epvideos ?? [], 'ChannelId');
    const channels = new Map((data.chvideos ?? []).map((c) => [String(c._id), c]));
    let unnamed = 0;
    for (const [id, eps] of episodes) {
      const c = channels.get(id);
      if (!c) unnamed++;
      const cover = legacyMediaPath(c?.Pic ?? c?.PicUrl);
      if (cover) this.media.add(cover);
      const list = legacyToman(c?.Price);
      const sale = legacyToman(c?.Discount);
      const first = [...eps].sort((a, b) => String(a._id).localeCompare(String(b._id)))[0];
      const { chapterId } = await this.upsertCourse('chvideos', id, {
        slug: `tt-${id.slice(-8)}`,
        // Some channels are missing from the export: titled from their first episode and flagged in the report.
        title: c ? sanitizePlain(String(c.Title ?? '')).trim() : `مجموعه ویدیویی: ${sanitizePlain(String(first?.Title ?? '')).trim().slice(0, 80)}`,
        description: c && cleanText(c.Disc) ? sanitizeRichHtml(String(c.Disc)) : null,
        priceRial: c ? (sale && sale > 0n ? sale : list) : null,
        cover,
      });
      await this.upsertEpisodes('epvideos', chapterId, eps, 'Pot');
      this.count('tebtubeChannels');
    }
    for (const id of channels.keys()) if (!episodes.has(id)) this.count('tebtubeChannelsWithoutEpisodes');
    if (unnamed) this.report.warnings.push(`${unnamed} Tebtube channels are missing from chvideos (title, price, cover unknown): imported with a temporary title, please name them in the admin panel.`);
  }

  private groupBy(rows: LegacyRow[], field: string) {
    const out = new Map<string, LegacyRow[]>();
    for (const r of rows) {
      const k = legacyId(r[field]);
      if (!k) continue;
      (out.get(k) ?? out.set(k, []).get(k)!).push(r);
    }
    return out;
  }

  // ---------------------------------------------------------------- codes and searches

  /** Imported switched off: they were for old campaigns; an admin re-enables the ones still wanted. */
  private async discountCodes(data: Collections) {
    for (const d of data.discountcodes ?? []) {
      const code = cleanText(d.Code);
      const pct = Number(d.Percent);
      if (!code || !Number.isInteger(pct) || pct < 1 || pct > 100) continue;
      const res = await this.db.insert(s.discountCodes).values({ code, percentOff: pct, isActive: false, maxUsesPerUser: 1 }).onConflictDoNothing().returning({ id: s.discountCodes.id });
      if (res.length) this.count('discountCodes');
    }
  }

  /** «orderfails» = searches that found nothing: kept as content-gap signal, without the mobile. */
  private async failedSearches(data: Collections) {
    if (!data.orderfails) return; // file not in this export: keep what an earlier run loaded
    const rows = data.orderfails
      .map((r) => ({ q: cleanText(r.Query), at: objectIdTime(String(r._id)) }))
      .filter((r): r is { q: string; at: Date } => !!r.q)
      .map((r) => ({ userId: null, queryNormalized: normalizePersian(r.q).slice(0, 300), scope: 'legacy', resultCount: 0, createdAt: r.at }));
    await this.db.delete(s.searchLogs).where(eq(s.searchLogs.scope, 'legacy'));
    for (const part of chunks(rows)) await this.db.insert(s.searchLogs).values(part);
    this.count('failedSearches', rows.length);
  }

  // ---------------------------------------------------------------- people

  private async people(data: Collections) {
    const p = this.report.people;
    const inc = (k: string, n = 1) => (p[k] = (p[k] ?? 0) + n);

    // Existing legacy users (re-run) by legacy id.
    const existing = new Map((await this.db.select({ id: s.legacyUsers.id, legacyId: s.legacyUsers.legacyId }).from(s.legacyUsers)).map((r) => [r.legacyId, r.id]));
    const byMobile = new Map<string, string>();
    const upsertUsers = async (rows: (typeof s.legacyUsers.$inferInsert)[]) => {
      const fresh = rows.filter((r) => !existing.has(r.legacyId));
      for (const part of chunks(fresh)) {
        const ins = await this.db.insert(s.legacyUsers).values(part).returning({ id: s.legacyUsers.id, legacyId: s.legacyUsers.legacyId });
        for (const r of ins) existing.set(r.legacyId, r.id);
      }
      for (const r of rows.filter((x) => !fresh.includes(x))) {
        await this.db.update(s.legacyUsers).set({ mobile: r.mobile, firstName: r.firstName, lastName: r.lastName, raw: r.raw }).where(eq(s.legacyUsers.id, existing.get(r.legacyId)!));
      }
    };

    const customers = data.customers ?? [];
    const rows: (typeof s.legacyUsers.$inferInsert)[] = [];
    for (const c of customers) {
      const mobile = legacyMobile(c.Mobile);
      if (!mobile) inc('customersInvalidMobile');
      const { firstName, lastName } = splitName(c.Name);
      rows.push({ batchId: this.batchId, legacyId: String(c._id), mobile, firstName: firstName ? sanitizePlain(firstName) : null, lastName: lastName ? sanitizePlain(lastName) : null, raw: c });
    }
    await upsertUsers(rows);
    for (const r of rows) if (r.mobile && !byMobile.has(r.mobile)) byMobile.set(r.mobile, existing.get(r.legacyId)!);
    inc('customers', customers.length);
    inc('customersDuplicateMobile', rows.filter((r) => r.mobile).length - byMobile.size);

    // Purchases reference users by mobile. A buyer missing from customers still gets a stub,
    // so the purchase is restored when that mobile logs in.
    const userFor = async (mobileRaw: unknown): Promise<string | null> => {
      const mobile = legacyMobile(mobileRaw);
      if (!mobile) return null;
      let id = byMobile.get(mobile);
      if (!id) {
        await upsertUsers([{ batchId: this.batchId, legacyId: `mobile:${mobile}`, mobile, raw: { source: 'purchase-only' } }]);
        id = existing.get(`mobile:${mobile}`)!;
        byMobile.set(mobile, id);
        inc('buyersMissingFromCustomers');
      }
      return id;
    };

    const purchases: (typeof s.legacyPurchases.$inferInsert)[] = [];
    const push = (x: Omit<typeof s.legacyPurchases.$inferInsert, 'batchId'>) => purchases.push({ ...x, batchId: this.batchId });

    // Membership period kept on the customer row.
    for (const c of customers) {
      const end = legacyDate(c.EndDate);
      const mobile = legacyMobile(c.Mobile);
      if (!end || !mobile) continue;
      const active = end > this.now;
      if (active) inc('activeMemberships');
      push({
        legacyUserId: existing.get(String(c._id))!,
        legacyPurchaseId: `membership:${c._id}`,
        itemType: 'membership_period',
        purchasedAt: legacyDate(c.StartDate),
        expiresAt: end,
        raw: { StartDate: c.StartDate, EndDate: c.EndDate },
        targetEntity: active ? 'subscription_period' : null,
      });
    }

    // Decks bought one by one or in packages (stores), resolved to new decks.
    const packages = new Map((data.fullcourses ?? []).map((f) => [String(f._id), legacyIdList(f.Course)]));
    for (const st of data.stores ?? []) {
      const uid = await userFor(st.Mobile);
      if (!uid) {
        inc('purchasesInvalidMobile');
        continue;
      }
      const ids = legacyIdList(st.Course).flatMap((x) => packages.get(x) ?? [x]);
      for (const lid of ids) {
        const deckId = this.mapped('courses', lid, 'flashcard_deck');
        push({ legacyUserId: uid, legacyPurchaseId: `stores:${st._id}:${lid}`, itemType: 'flashcard_deck', itemRef: lid, purchasedAt: legacyDate(st.Date), raw: { store: st._id, item: lid }, targetEntity: deckId ? 'flashcard_deck' : null, targetId: deckId ?? null });
        inc(deckId ? 'deckPurchases' : 'deckPurchasesUnknownDeck');
      }
    }
    const owned = async (collection: string, field: string, itemType: string, targetCollection: string | null) => {
      for (const st of data[collection] ?? []) {
        const uid = await userFor(st.Mobile);
        if (!uid) {
          inc('purchasesInvalidMobile');
          continue;
        }
        for (const lid of legacyIdList(st[field])) {
          const courseId = targetCollection ? this.mapped(targetCollection, lid, 'course') : undefined;
          push({ legacyUserId: uid, legacyPurchaseId: `${collection}:${st._id}:${lid}`, itemType, itemRef: lid, purchasedAt: legacyDate(st.Date), raw: { store: st._id, item: lid }, targetEntity: courseId ? 'course' : null, targetId: courseId ?? null });
          inc(`${itemType}Purchases${courseId ? '' : 'Unmapped'}`);
        }
      }
    };
    await owned('storevideos', 'VideoId', 'tebtube_channel', 'chvideos');
    await owned('storevideocourses', 'VideoCourseId', 'video_course', 'chvideocourses');
    await owned('storebooks', 'BookId', 'book', null);
    await owned('storepodcasts', 'PodcastId', 'podcast', null);

    // Payment history (gateway transactions): kept for support and finance, grants nothing by itself.
    const payments = async (collection: string, kind: string) => {
      for (const t of data[collection] ?? []) {
        const uid = await userFor(t.Mobile);
        if (!uid) {
          inc('paymentsInvalidMobile');
          continue;
        }
        const ok = Number(t.StatusNumber) === 100;
        push({
          legacyUserId: uid,
          legacyPurchaseId: `${collection}:${t._id}`,
          itemType: `payment_${kind}`,
          itemRef: legacyId(t.CourseId ?? t.VideoCourseId ?? t.ChannelVideo) ?? null,
          amountRial: legacyToman(t.Amount),
          purchasedAt: legacyDate(t.Date),
          raw: { status: ok ? 'paid' : 'failed', statusNumber: t.StatusNumber, refId: t.RId ? String(t.RId).replace(/\.0$/, '') : null },
        });
        inc(ok ? 'paymentsPaid' : 'paymentsFailed');
      }
    };
    await payments('transactionmemberships', 'membership');
    await payments('transactions', 'flashcard');
    await payments('transactionvideos', 'tebtube');
    await payments('transactionvideocourses', 'video_course');

    for (const part of chunks(purchases)) {
      await this.db
        .insert(s.legacyPurchases)
        .values(part)
        .onConflictDoUpdate({
          target: s.legacyPurchases.legacyPurchaseId,
          set: {
            legacyUserId: sql`excluded.legacy_user_id`,
            targetEntity: sql`excluded.target_entity`,
            targetId: sql`excluded.target_id`,
            expiresAt: sql`excluded.expires_at`,
            amountRial: sql`excluded.amount_rial`,
            raw: sql`excluded.raw`,
          },
        });
    }
    inc('legacyPurchases', purchases.length);
    inc('legacyUsers', existing.size);
  }

  /** Users who already have an account in the new system get their purchases now. */
  private async applyExisting() {
    const matches = await this.db
      .selectDistinct({ userId: s.users.id, mobile: s.users.mobile })
      .from(s.users)
      .innerJoin(s.legacyUsers, eq(s.legacyUsers.mobile, s.users.mobile));
    const applier = new LegacyApplier();
    let applied = 0;
    for (const m of matches) {
      applied += await this.db.transaction((tx) => applier.apply(tx, m.userId, m.mobile, this.now));
    }
    this.report.people.existingUsersMatched = matches.length;
    this.report.people.grantsAppliedToExistingUsers = applied;
  }
}
