import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { InjectDb, type Db } from '../../db/database.module.js';
import { books } from '../../db/schema/index.js';
import { fileOf, productFileUrl, productLinkUrl } from './product-files.js';

@Injectable()
export class BooksService {
  constructor(@InjectDb() private readonly db: Db) {}

  async row(bookId: string) {
    const [b] = await this.db.select().from(books).where(eq(books.id, bookId));
    return b ?? null;
  }

  /** Book facts; the file link only for callers who may read it. */
  async detail(bookId: string, canUse: boolean) {
    const b = await this.row(bookId);
    const file = !b || !canUse ? null : b.fileKey ? { kind: 'upload' as const, url: productFileUrl(bookId, fileOf(b.fileKey)) } : b.fileUrl ? { kind: 'link' as const, url: productLinkUrl(bookId) } : null;
    return {
      author: b?.author ?? null,
      publisher: b?.publisher ?? null,
      pages: b?.pages ?? null,
      file,
      preview: b?.previewKey ? { url: productFileUrl(bookId, fileOf(b.previewKey)) } : null,
    };
  }
}
