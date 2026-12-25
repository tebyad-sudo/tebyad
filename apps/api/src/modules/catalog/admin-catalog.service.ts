import { readFile, rm } from 'node:fs/promises';
import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { books, courses, flashcardDecks, podcastEpisodes, podcasts, productEntitlements, products } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { lockUserAccess } from '../billing/access-lock.js';
import { StorageProvider } from '../storage/storage.js';
import { CatalogService } from './catalog.service.js';
import type { EpisodeInput, ProductCreate, ProductUpdate } from './admin-catalog.schemas.js';
import { type FileType, fileOf, hashedName, productFileKey, productPublicKey, productPublicUrl, sha256Hex } from './product-files.js';

type Actor = { userId: string; ip: string | null };
type Product = typeof products.$inferSelect;
type Upload = { path?: string; buffer?: Buffer; originalname: string };

const bad = (code: string, message: string) => new ApiError(HttpStatus.BAD_REQUEST, code, message);
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND', 'محصول پیدا نشد');

/** JSON-safe product for the admin (money as strings). */
export function adminProductView(p: Product) {
  return { ...p, priceRial: p.priceRial?.toString() ?? null, salePriceRial: p.salePriceRial?.toString() ?? null };
}

/**
 * Pricing rules on the merged row, with Persian messages (the DB checks are the
 * same rules as a last line of defence).
 */
export function validatePricing(p: { accessMode: string; priceRial: bigint | null; salePriceRial: bigint | null; saleStartsAt: Date | null; saleEndsAt: Date | null }) {
  const sold = p.accessMode === 'purchase' || p.accessMode === 'subscription_or_purchase';
  if (sold && p.priceRial === null) throw bad('PRICE_REQUIRED', 'برای محصول فروشی قیمت لازم است');
  if (p.salePriceRial !== null && (p.priceRial === null || p.salePriceRial >= p.priceRial)) {
    throw bad('SALE_NOT_BELOW_PRICE', 'قیمت تخفیفی باید کمتر از قیمت اصلی باشد');
  }
  if (p.saleStartsAt && p.saleEndsAt && p.saleEndsAt <= p.saleStartsAt) throw bad('SALE_WINDOW', 'پایان تخفیف باید بعد از شروع آن باشد');
}

const opt = <T, R>(v: T | null | undefined, f: (x: T) => R): R | null | undefined => (v === undefined ? undefined : v === null ? null : f(v));

/** Full catalog admin (DEC-066): every kind, pricing, files, soft delete. Every change is audited. */
@Injectable()
export class AdminCatalogService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly storage: StorageProvider,
    private readonly catalog: CatalogService,
  ) {}

  private who(a: Actor) {
    return { actorUserId: a.userId, ip: a.ip };
  }

  async list(q: { kind?: Product['kind']; q?: string; deleted: '0' | '1' }) {
    const rows = await this.db
      .select()
      .from(products)
      .where(
        and(
          q.kind ? eq(products.kind, q.kind) : undefined,
          q.deleted === '1' ? isNotNull(products.deletedAt) : isNull(products.deletedAt),
          q.q ? or(ilike(products.title, `%${q.q.replace(/[%_\\]/g, '\\$&')}%`), ilike(products.slug, `%${q.q.replace(/[%_\\]/g, '\\$&')}%`)) : undefined,
        ),
      )
      .orderBy(asc(products.kind), asc(products.sortOrder), desc(products.createdAt))
      .limit(1000);
    return rows.map(adminProductView);
  }

  private async row(id: string) {
    const [p] = await this.db.select().from(products).where(eq(products.id, id));
    if (!p) throw notFound();
    return p;
  }

  /** Product with its kind-specific row, episodes and owner count. */
  async get(id: string) {
    const p = await this.row(id);
    const [owners] = await this.db.select({ n: sql<number>`count(*)::int` }).from(productEntitlements).where(eq(productEntitlements.productId, id));
    const base = { ...adminProductView(p), owners: owners!.n };
    switch (p.kind) {
      case 'course':
      case 'channel': {
        const [c] = await this.db.select().from(courses).where(eq(courses.id, id));
        return { ...base, course: c ?? null };
      }
      case 'podcast': {
        const [pc] = await this.db.select().from(podcasts).where(eq(podcasts.id, id));
        const episodes = await this.db
          .select()
          .from(podcastEpisodes)
          .where(and(eq(podcastEpisodes.podcastId, id), isNull(podcastEpisodes.deletedAt)))
          .orderBy(asc(podcastEpisodes.sortOrder), asc(podcastEpisodes.createdAt));
        return { ...base, podcast: pc ?? null, episodes };
      }
      case 'book': {
        const [b] = await this.db.select().from(books).where(eq(books.id, id));
        return { ...base, book: b ?? null };
      }
      case 'flashcard_deck': {
        const [d] = await this.db.select().from(flashcardDecks).where(eq(flashcardDecks.id, id));
        return { ...base, deck: d ?? null };
      }
    }
  }

  private productValues(input: ProductUpdate) {
    return {
      slug: input.slug,
      title: input.title === undefined ? undefined : sanitizePlain(input.title),
      summary: opt(input.summary, sanitizePlain),
      description: opt(input.description, sanitizeRichHtml),
      accessMode: input.accessMode,
      priceRial: opt(input.priceRial, BigInt),
      salePriceRial: opt(input.salePriceRial, BigInt),
      saleStartsAt: opt(input.saleStartsAt, (s) => new Date(s)),
      saleEndsAt: opt(input.saleEndsAt, (s) => new Date(s)),
      accessDays: input.accessDays,
      isPublished: input.isPublished,
      sortOrder: input.sortOrder,
    };
  }

  private async slugFree(slug: string, except?: string) {
    const [taken] = await this.db.select({ id: products.id }).from(products).where(eq(products.slug, slug));
    if (taken && taken.id !== except) throw new ApiError(HttpStatus.CONFLICT, 'SLUG_EXISTS', 'محصولی با این نشانی وجود دارد');
  }

  async create(input: ProductCreate, actor: Actor) {
    const values = this.productValues(input);
    validatePricing({
      accessMode: input.accessMode,
      priceRial: values.priceRial ?? null,
      salePriceRial: values.salePriceRial ?? null,
      saleStartsAt: values.saleStartsAt ?? null,
      saleEndsAt: values.saleEndsAt ?? null,
    });
    await this.slugFree(input.slug);
    const id = await this.db.transaction(async (tx) => {
      const [p] = await tx
        .insert(products)
        .values({ ...values, kind: input.kind, slug: input.slug, title: values.title!, accessMode: input.accessMode })
        .returning({ id: products.id });
      const pid = p!.id;
      if (input.kind === 'course' || input.kind === 'channel') {
        await tx.insert(courses).values({ id: pid, certificateThresholdPercent: input.certificateThresholdPercent ?? 50 });
      } else if (input.kind === 'podcast') {
        await tx.insert(podcasts).values({ id: pid, host: opt(input.host, sanitizePlain) ?? null });
      } else {
        await tx.insert(books).values({ id: pid, author: opt(input.author, sanitizePlain) ?? null, publisher: opt(input.publisher, sanitizePlain) ?? null, pages: input.pages ?? null });
      }
      return pid;
    });
    const after = await this.get(id);
    await this.audit.log({ ...this.who(actor), action: 'product.create', entityType: 'product', entityId: id, after });
    this.catalog.invalidate();
    return after;
  }

  async update(id: string, input: ProductUpdate, actor: Actor) {
    const before = await this.get(id);
    const cur = await this.row(id);
    const values = this.productValues(input);
    const merged = { ...cur, ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) } as Product;
    validatePricing(merged);
    if (input.slug) await this.slugFree(input.slug, id);
    await this.db.transaction(async (tx) => {
      await tx.update(products).set({ ...values, updatedAt: new Date() }).where(eq(products.id, id));
      if ((cur.kind === 'course' || cur.kind === 'channel') && input.certificateThresholdPercent !== undefined) {
        await tx.update(courses).set({ certificateThresholdPercent: input.certificateThresholdPercent, updatedAt: new Date() }).where(eq(courses.id, id));
      }
      if (cur.kind === 'podcast' && input.host !== undefined) {
        await tx.update(podcasts).set({ host: opt(input.host, sanitizePlain) ?? null, updatedAt: new Date() }).where(eq(podcasts.id, id));
      }
      if (cur.kind === 'book' && (input.author !== undefined || input.publisher !== undefined || input.pages !== undefined)) {
        await tx
          .update(books)
          .set({ author: opt(input.author, sanitizePlain), publisher: opt(input.publisher, sanitizePlain), pages: input.pages, updatedAt: new Date() })
          .where(eq(books.id, id));
      }
    });
    const after = await this.get(id);
    await this.audit.log({ ...this.who(actor), action: 'product.update', entityType: 'product', entityId: id, before, after });
    this.catalog.invalidate();
    return after;
  }

  /** Soft delete: hidden from the shop and checkout; owners keep access. */
  async remove(id: string, actor: Actor) {
    await this.row(id);
    await this.db.update(products).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(products.id, id));
    await this.audit.log({ ...this.who(actor), action: 'product.delete', entityType: 'product', entityId: id });
    this.catalog.invalidate();
    return { deleted: true };
  }

  async restore(id: string, actor: Actor) {
    await this.row(id);
    await this.db.update(products).set({ deletedAt: null, updatedAt: new Date() }).where(eq(products.id, id));
    await this.audit.log({ ...this.who(actor), action: 'product.restore', entityType: 'product', entityId: id });
    this.catalog.invalidate();
    return this.get(id);
  }

  // ------------------------------------------------------------------ files

  /** Stores an upload under its content hash; returns the file name. Temp files are removed. */
  private async store(productId: string, type: FileType, file: Upload, visibility: 'public' | 'protected') {
    try {
      const data = file.buffer ?? (await readFile(file.path!));
      const name = hashedName(type, file.originalname, sha256Hex(data));
      const key = visibility === 'public' ? productPublicKey(productId, name) : productFileKey(productId, name);
      if (file.path) await this.storage.putFile(key, file.path);
      else await this.storage.put(key, data);
      return { name, key };
    } finally {
      if (file.path) await rm(file.path, { force: true });
    }
  }

  async setCover(id: string, file: Upload, actor: Actor) {
    await this.row(id);
    const { name } = await this.store(id, 'image', file, 'public');
    const url = productPublicUrl(id, name);
    await this.db.update(products).set({ coverPath: url, updatedAt: new Date() }).where(eq(products.id, id));
    await this.audit.log({ ...this.who(actor), action: 'product.cover', entityType: 'product', entityId: id, after: { coverPath: url } });
    this.catalog.invalidate();
    return { coverPath: url };
  }

  async addGalleryImage(id: string, file: Upload, actor: Actor) {
    const p = await this.row(id);
    if (p.gallery.length >= 20) throw bad('GALLERY_FULL', 'حداکثر ۲۰ تصویر');
    const { name } = await this.store(id, 'image', file, 'public');
    const gallery = [...new Set([...p.gallery, productPublicUrl(id, name)])];
    await this.db.update(products).set({ gallery, updatedAt: new Date() }).where(eq(products.id, id));
    await this.audit.log({ ...this.who(actor), action: 'product.gallery', entityType: 'product', entityId: id, after: { gallery } });
    this.catalog.invalidate();
    return { gallery };
  }

  async setGallery(id: string, gallery: string[], actor: Actor) {
    const p = await this.row(id);
    // Only reorder/remove existing images; new ones come through upload.
    const kept = gallery.filter((g) => p.gallery.includes(g));
    await this.db.update(products).set({ gallery: kept, updatedAt: new Date() }).where(eq(products.id, id));
    await this.audit.log({ ...this.who(actor), action: 'product.gallery', entityType: 'product', entityId: id, before: { gallery: p.gallery }, after: { gallery: kept } });
    this.catalog.invalidate();
    return { gallery: kept };
  }

  private async requireKind(id: string, kind: Product['kind']) {
    const p = await this.row(id);
    if (p.kind !== kind) throw bad('WRONG_KIND', 'این عملیات برای این نوع محصول نیست');
    return p;
  }

  /** Book file: an upload (pdf/epub) or an https link, never both. */
  async setBookFile(id: string, src: { file?: Upload; fileUrl?: string }, actor: Actor) {
    await this.requireKind(id, 'book');
    const values = src.file ? { fileKey: (await this.store(id, 'book', src.file, 'protected')).key, fileUrl: null } : { fileKey: null, fileUrl: src.fileUrl! };
    await this.db.update(books).set({ ...values, updatedAt: new Date() }).where(eq(books.id, id));
    await this.audit.log({ ...this.who(actor), action: 'book.file', entityType: 'product', entityId: id, after: values });
    return { fileKey: values.fileKey ? fileOf(values.fileKey) : null, fileUrl: values.fileUrl };
  }

  async setBookPreview(id: string, file: Upload, actor: Actor) {
    await this.requireKind(id, 'book');
    const { key } = await this.store(id, 'book', file, 'protected');
    await this.db.update(books).set({ previewKey: key, updatedAt: new Date() }).where(eq(books.id, id));
    await this.audit.log({ ...this.who(actor), action: 'book.preview', entityType: 'product', entityId: id, after: { previewKey: key } });
    return { previewKey: fileOf(key) };
  }

  private episodeValues(input: EpisodeInput) {
    return {
      title: sanitizePlain(input.title),
      descriptionHtml: opt(input.descriptionHtml, sanitizeRichHtml),
      durationSeconds: input.durationSeconds,
      isFreePreview: input.isFreePreview,
      sortOrder: input.sortOrder,
      publishedAt: opt(input.publishedAt, (s) => new Date(s)),
    };
  }

  async addEpisode(id: string, input: EpisodeInput, file: Upload | undefined, actor: Actor) {
    await this.requireKind(id, 'podcast');
    if (file && input.audioUrl) throw bad('ONE_SOURCE', 'یا فایل صوتی بارگذاری کنید یا لینک بدهید، نه هر دو');
    const audioKey = file ? (await this.store(id, 'audio', file, 'protected')).key : null;
    const [e] = await this.db
      .insert(podcastEpisodes)
      .values({ ...this.episodeValues(input), podcastId: id, audioKey, audioUrl: input.audioUrl ?? null })
      .returning();
    await this.audit.log({ ...this.who(actor), action: 'episode.create', entityType: 'podcast_episode', entityId: e!.id, after: e });
    return e!;
  }

  async updateEpisode(id: string, episodeId: string, input: EpisodeInput, file: Upload | undefined, actor: Actor) {
    await this.requireKind(id, 'podcast');
    const [before] = await this.db.select().from(podcastEpisodes).where(and(eq(podcastEpisodes.id, episodeId), eq(podcastEpisodes.podcastId, id), isNull(podcastEpisodes.deletedAt)));
    if (!before) throw new ApiError(HttpStatus.NOT_FOUND, 'EPISODE_NOT_FOUND', 'قسمت پیدا نشد');
    if (file && input.audioUrl) throw bad('ONE_SOURCE', 'یا فایل صوتی بارگذاری کنید یا لینک بدهید، نه هر دو');
    const source = file ? { audioKey: (await this.store(id, 'audio', file, 'protected')).key, audioUrl: null } : input.audioUrl ? { audioKey: null, audioUrl: input.audioUrl } : {};
    const [after] = await this.db
      .update(podcastEpisodes)
      .set({ ...this.episodeValues(input), ...source, updatedAt: new Date() })
      .where(eq(podcastEpisodes.id, episodeId))
      .returning();
    await this.audit.log({ ...this.who(actor), action: 'episode.update', entityType: 'podcast_episode', entityId: episodeId, before, after });
    return after!;
  }

  async removeEpisode(id: string, episodeId: string, actor: Actor) {
    await this.requireKind(id, 'podcast');
    const [e] = await this.db
      .update(podcastEpisodes)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(podcastEpisodes.id, episodeId), eq(podcastEpisodes.podcastId, id), isNull(podcastEpisodes.deletedAt)))
      .returning({ id: podcastEpisodes.id });
    if (!e) throw new ApiError(HttpStatus.NOT_FOUND, 'EPISODE_NOT_FOUND', 'قسمت پیدا نشد');
    await this.audit.log({ ...this.who(actor), action: 'episode.delete', entityType: 'podcast_episode', entityId: episodeId });
    return { deleted: true };
  }

  /**
   * Manual grant (support/promo). null days = permanent. What the user bought (or brought
   * from the previous system) is never shortened and keeps its source; only an earlier
   * manual grant is replaced.
   */
  async grant(id: string, userId: string, days: number | null, actor: Actor) {
    await this.row(id);
    const granted = days === null ? null : new Date(Date.now() + days * 86_400_000);
    const endsAt = await this.db.transaction(async (tx) => {
      await lockUserAccess(tx, userId);
      const owned = and(eq(productEntitlements.userId, userId), eq(productEntitlements.productId, id));
      const [before] = await tx.select().from(productEntitlements).where(owned).for('update');
      const keep = before && before.source !== 'admin_grant' && granted !== null && (before.endsAt === null || before.endsAt > granted);
      const end = keep ? before.endsAt : granted;
      if (before) await tx.update(productEntitlements).set({ endsAt: end, updatedAt: new Date() }).where(owned);
      else await tx.insert(productEntitlements).values({ productId: id, userId, source: 'admin_grant', endsAt: end });
      await this.audit.log({ ...this.who(actor), action: 'product.grant', entityType: 'product', entityId: id, before: before ?? null, after: { userId, endsAt: end } }, tx);
      return end;
    });
    return { granted: true, endsAt };
  }

  async revoke(id: string, userId: string, actor: Actor) {
    const [e] = await this.db
      .delete(productEntitlements)
      .where(and(eq(productEntitlements.productId, id), eq(productEntitlements.userId, userId), eq(productEntitlements.source, 'admin_grant')))
      .returning();
    // Purchases and legacy carry-overs are never taken back here (no refunds, DEC-051).
    if (!e) throw new ApiError(HttpStatus.NOT_FOUND, 'GRANT_NOT_FOUND', 'دسترسی دستی برای این کاربر پیدا نشد');
    await this.audit.log({ ...this.who(actor), action: 'product.revoke', entityType: 'product', entityId: id, before: e });
    return { revoked: true };
  }
}
