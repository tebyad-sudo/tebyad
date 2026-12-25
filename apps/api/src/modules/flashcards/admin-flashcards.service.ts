import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { and, desc, eq, getTableColumns, notInArray, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { cellHtml, failIfErrors, readExcelRows, type RowError } from '../../common/excel-rows.js';
import { normalizePersian } from '@tebyad/shared';
import { flashcardDecks, flashcards, products } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { StorageProvider } from '../storage/storage.js';
import { AnkiFormatError, parseApkg, rewriteMedia } from './anki-import.js';
import type { DeckUpdate } from './flashcards.schemas.js';

type Actor = { userId: string; ip: string | null };
const CHUNK = 1000;

export const mediaUrl = (deckId: string, fileName: string) => `/api/flashcards/media/${deckId}/${fileName}`;
/** Decks get a random slug; admins can rename it in the catalog admin. */
export const deckSlug = () => `deck-${randomBytes(6).toString('hex')}`;
export const mediaKey = (deckId: string, fileName: string) => `flashcards/${deckId}/${fileName}`;

@Injectable()
export class AdminFlashcardsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly storage: StorageProvider,
  ) {}

  /** Deck rows with their product fields (title, publish state, ...; ADR-0015). */
  private deckRows() {
    return this.db
      .select({
        ...getTableColumns(flashcardDecks),
        slug: products.slug,
        title: products.title,
        description: products.description,
        coverPath: products.coverPath,
        isPublished: products.isPublished,
        sortOrder: products.sortOrder,
        accessMode: products.accessMode,
        deletedAt: products.deletedAt,
      })
      .from(flashcardDecks)
      .innerJoin(products, eq(products.id, flashcardDecks.id));
  }

  listDecks() {
    return this.deckRows().orderBy(desc(flashcardDecks.createdAt));
  }

  private async deck(id: string) {
    const [row] = await this.deckRows().where(eq(flashcardDecks.id, id));
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'DECK_NOT_FOUND', 'دسته کارت پیدا نشد');
    return row;
  }

  async updateDeck(id: string, input: DeckUpdate, actor: Actor) {
    const before = await this.deck(id);
    await this.db
      .update(products)
      .set({ title: sanitizePlain(input.title), description: input.description ? sanitizeRichHtml(input.description) : null, isPublished: input.isPublished, updatedAt: new Date() })
      .where(eq(products.id, id));
    if (input.source !== undefined) {
      await this.db.update(flashcardDecks).set({ source: input.source ? sanitizePlain(input.source) : null, updatedAt: new Date() }).where(eq(flashcardDecks.id, id));
    }
    const after = await this.deck(id);
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'flashcard_deck.update', entityType: 'flashcard_deck', entityId: id, before, after });
    return after;
  }

  /**
   * Excel import (ADM-01): one card per row (front, back, optional chapter and id).
   * Into an existing deck cards with the same id (or, without an id, the same
   * front text) are updated, others added; nothing is removed. A new deck starts
   * unpublished. Every row is checked first; one bad row imports nothing.
   */
  async importExcel(buffer: Buffer, opts: { deckId?: string; title?: string; dryRun: boolean; skipInvalid?: boolean }, actor: Actor) {
    const rows = await readExcelRows(buffer, {
      front: ['رو', 'روی کارت', 'سوال', 'سؤال', 'front'],
      back: ['پشت', 'پشت کارت', 'پاسخ', 'جواب', 'back'],
      chapter: ['فصل', 'بخش', 'chapter'],
      id: ['شناسه', 'کد', 'guid'],
    }, ['front', 'back', 'chapter']);
    if (rows.length === 0) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'EXCEL_EMPTY', 'هیچ کارتی در فایل نبود');
    if (!opts.deckId && !opts.title) throw new ApiError(HttpStatus.BAD_REQUEST, 'TITLE_REQUIRED', 'برای دک جدید عنوان لازم است');
    if (opts.deckId) await this.deck(opts.deckId);
    const errors: RowError[] = [];
    const seen = new Map<string, number>();
    const cards: { ankiGuid: string; frontHtml: string; backHtml: string; chapter: string | null }[] = [];
    for (const r of rows) {
      if (!r.front || !r.back) {
        errors.push({ row: r.__row, message: 'روی کارت و پشت کارت هر دو لازم است' });
        continue;
      }
      const guid = `xlsx:${r.id ? sanitizePlain(r.id).slice(0, 100) : createHash('sha1').update(normalizePersian(r.front)).digest('hex')}`;
      const dup = seen.get(guid);
      if (dup) {
        errors.push({ row: r.__row, message: `تکراری با ردیف ${dup}` });
        continue;
      }
      seen.set(guid, r.__row);
      cards.push({ ankiGuid: guid, frontHtml: cellHtml(r.front), backHtml: cellHtml(r.back), chapter: r.chapter ? sanitizePlain(r.chapter).slice(0, 200) : null });
    }
    if (!opts.skipInvalid || cards.length === 0) failIfErrors(errors);
    if (opts.dryRun) return { imported: 0, valid: cards.length, skipped: errors, dryRun: true, deck: null };

    const deckId = await this.db.transaction(async (tx) => {
      let id = opts.deckId;
      if (!id) {
        const [p] = await tx
          .insert(products)
          .values({ kind: 'flashcard_deck', slug: deckSlug(), title: sanitizePlain(opts.title!), accessMode: 'subscription', isPublished: false })
          .returning({ id: products.id });
        await tx.insert(flashcardDecks).values({ id: p!.id, sourceFileName: 'excel' });
        id = p!.id;
      }
      const [{ max }] = (await tx.select({ max: sql<number>`coalesce(max(${flashcards.sortOrder}), -1)::int` }).from(flashcards).where(eq(flashcards.deckId, id))) as [{ max: number }];
      const values = cards.map((c, i) => ({ ...c, deckId: id!, sortOrder: max + 1 + i }));
      for (let i = 0; i < values.length; i += CHUNK) {
        await tx
          .insert(flashcards)
          .values(values.slice(i, i + CHUNK))
          .onConflictDoUpdate({
            target: [flashcards.deckId, flashcards.ankiGuid],
            set: { frontHtml: sql`excluded.front_html`, backHtml: sql`excluded.back_html`, chapter: sql`excluded.chapter`, updatedAt: new Date() },
          });
      }
      await tx
        .update(flashcardDecks)
        .set({ cardCount: sql`(SELECT count(*)::int FROM ${flashcards} WHERE ${flashcards.deckId} = ${id})`, importedAt: new Date() })
        .where(eq(flashcardDecks.id, id));
      await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'flashcard_deck.import_excel', entityType: 'flashcard_deck', entityId: id, after: { cards: cards.length } }, tx);
      return id;
    });
    return { imported: cards.length, valid: cards.length, skipped: errors, dryRun: false, deck: await this.deck(deckId) };
  }

  /**
   * Imports an .apkg. New decks start unpublished so an admin can check them first.
   * Re-importing into a deck updates cards with the same Anki GUID, adds new ones
   * and removes cards that are no longer in the package (their review history goes too).
   */
  async importApkg(file: { buffer: Buffer; originalname: string }, opts: { deckId?: string; title?: string }, actor: Actor) {
    let parsed;
    try {
      parsed = await parseApkg(file.buffer);
    } catch (e) {
      if (e instanceof AnkiFormatError) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'ANKI_FORMAT', e.message);
      throw e;
    }
    if (parsed.cards.length === 0) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'ANKI_EMPTY', 'هیچ کارت قابل‌استفاده‌ای در فایل نبود');

    const sha = createHash('sha256').update(file.buffer).digest('hex');
    const title = sanitizePlain(opts.title ?? parsed.title ?? file.originalname.replace(/\.apkg$/i, ''));

    let deckId = opts.deckId;
    if (deckId) {
      await this.deck(deckId);
    } else {
      deckId = await this.db.transaction(async (tx) => {
        const [p] = await tx
          .insert(products)
          .values({ kind: 'flashcard_deck', slug: deckSlug(), title, accessMode: 'subscription', isPublished: false })
          .returning({ id: products.id });
        await tx.insert(flashcardDecks).values({ id: p!.id, sourceFileName: file.originalname });
        return p!.id;
      });
    }

    // Media first (content-addressed file names, so re-imports overwrite identical files).
    const urlByName = new Map<string, string>();
    for (const m of parsed.media.values()) {
      const fileName = `${m.sha256.slice(0, 32)}.${m.ext}`;
      await this.storage.put(mediaKey(deckId, fileName), m.data);
      urlByName.set(m.name, mediaUrl(deckId, fileName));
    }
    const urlFor = (name: string) => urlByName.get(name) ?? null;

    const rows = parsed.cards.map((c, i) => ({
      deckId: deckId!,
      ankiGuid: c.guid,
      frontHtml: sanitizeRichHtml(rewriteMedia(c.frontHtml, urlFor)),
      backHtml: sanitizeRichHtml(rewriteMedia(c.backHtml, urlFor)),
      media: c.media.filter((n) => urlByName.has(n)).map((n) => ({ name: n, url: urlByName.get(n) })),
      sortOrder: i,
    }));

    const result = await this.db.transaction(async (tx) => {
      for (let i = 0; i < rows.length; i += CHUNK) {
        await tx
          .insert(flashcards)
          .values(rows.slice(i, i + CHUNK))
          .onConflictDoUpdate({
            target: [flashcards.deckId, flashcards.ankiGuid],
            set: {
              frontHtml: sql`excluded.front_html`,
              backHtml: sql`excluded.back_html`,
              media: sql`excluded.media`,
              sortOrder: sql`excluded.sort_order`,
              updatedAt: new Date(),
            },
          });
      }
      const removed = await tx
        .delete(flashcards)
        .where(and(eq(flashcards.deckId, deckId!), notInArray(flashcards.ankiGuid, rows.map((r) => r.ankiGuid))))
        .returning({ id: flashcards.id });
      await tx
        .update(flashcardDecks)
        .set({ cardCount: rows.length, sourceFileName: file.originalname, sourceSha256: sha, importedAt: new Date() })
        .where(eq(flashcardDecks.id, deckId!));
      await this.audit.log(
        {
          actorUserId: actor.userId,
          ip: actor.ip,
          action: 'flashcard_deck.import',
          entityType: 'flashcard_deck',
          entityId: deckId!,
          after: { cards: rows.length, removed: removed.length, media: urlByName.size, sha256: sha },
        },
        tx,
      );
      return { removed: removed.length };
    });

    return { deck: await this.deck(deckId), cards: rows.length, removed: result.removed, media: urlByName.size, warnings: parsed.warnings };
  }
}
