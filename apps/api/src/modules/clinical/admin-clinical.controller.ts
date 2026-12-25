import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import type {} from 'multer';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { AdminClinicalService } from './admin-clinical.service.js';
import { ClinicalInlineImages } from './clinical-media.js';
import {
  type ArticleInput,
  articleListQuerySchema,
  articleSchema,
  type BulkStatusInput,
  bulkStatusSchema,
  categoryPatchSchema,
  categorySchema,
  type CategoryInput,
  rollbackSchema,
  statusSchema,
} from './admin-clinical.schemas.js';
import { type ParsedArticle, parseWordArticle } from './word-import.js';

const searchGapsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** Files per bulk request; the panel sends thousands of files in batches of this size. */
export const DOCX_BULK_MAX = 20;
const bulkSchema = z.object({ categoryId: z.uuid(), onDuplicate: z.enum(['skip', 'update']).default('skip') });

const excelSchema = bulkSchema.extend({ dryRun: z.enum(['true', 'false']).default('false') });

const isDocx = (file: Express.Multer.File) =>
  file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && (file.mimetype === DOCX_MIME || file.originalname.toLowerCase().endsWith('.docx'));
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
/** Checked by content, not by name. */
const imageType = (file: Express.Multer.File): string | null => {
  const type = IMAGE_TYPES[file.originalname.split('.').pop()?.toLowerCase() ?? ''];
  if (!type) return null;
  const b = file.buffer;
  const ok = b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) || b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) || /^GIF8[79]a/.test(b.toString('latin1', 0, 6)) || (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP');
  return ok ? type : null;
};
const imageTitle = (name: string) => name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'تصویر';
/** multer gives the name as latin1 bytes. */
const fileName = (file: Express.Multer.File) => Buffer.from(file.originalname, 'latin1').toString('utf8');

@Controller('admin/clinical')
@Roles('content_admin')
export class AdminClinicalController {
  constructor(
    private readonly svc: AdminClinicalService,
    private readonly images: ClinicalInlineImages,
  ) {}

  private actor(auth: AuthContext, req: Request) {
    return { userId: auth.userId, ip: clientIp(req) };
  }

  @Get('search-gaps')
  searchGaps(@Query({ schema: searchGapsQuerySchema }) q: z.infer<typeof searchGapsQuerySchema>) {
    return this.svc.searchGaps(q.days, q.limit);
  }

  @Post('categories')
  createCategory(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: categorySchema }) dto: CategoryInput) {
    return this.svc.createCategory(dto, this.actor(auth, req));
  }

  @Patch('categories/:id')
  updateCategory(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: categoryPatchSchema }) dto: Partial<CategoryInput>,
  ) {
    return this.svc.updateCategory(id, dto, this.actor(auth, req));
  }

  @Delete('categories/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteCategory(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.deleteCategory(id, this.actor(auth, req));
  }

  @Get('articles')
  list(@Query({ schema: articleListQuerySchema }) q: z.infer<typeof articleListQuerySchema>) {
    return this.svc.listArticles(q);
  }

  @Get('articles/:id')
  get(@Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.getArticle(id);
  }

  @Post('articles')
  create(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: articleSchema }) dto: ArticleInput) {
    return this.svc.createArticle(dto, this.actor(auth, req));
  }

  @Put('articles/:id')
  update(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: articleSchema }) dto: ArticleInput,
  ) {
    return this.svc.updateArticle(id, dto, this.actor(auth, req));
  }

  /** Publish or archive a selection, or all drafts of a category at once. */
  @Post('articles/status')
  @HttpCode(HttpStatus.OK)
  setStatusBulk(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: bulkStatusSchema }) dto: BulkStatusInput) {
    return this.svc.setStatusBulk(dto, this.actor(auth, req));
  }

  @Post('articles/:id/status')
  @HttpCode(HttpStatus.OK)
  setStatus(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: statusSchema }) dto: z.infer<typeof statusSchema>,
  ) {
    return this.svc.setStatus(id, dto.status, this.actor(auth, req));
  }

  @Get('articles/:id/revisions')
  revisions(@Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.listRevisions(id);
  }

  @Post('articles/:id/rollback')
  @HttpCode(HttpStatus.OK)
  rollback(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: rollbackSchema }) dto: z.infer<typeof rollbackSchema>,
  ) {
    return this.svc.rollback(id, dto.version, this.actor(auth, req));
  }

  /**
   * Word import (DEC-026). multipart/form-data: `file` (.docx), `categoryId`,
   * optional `articleId` to create a new version of an existing article.
   * Always saved as a draft-or-current-status; returns parser warnings.
   */
  @Post('articles/import-docx')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024, files: 1 } }))
  async importDocx(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body({ schema: z.object({ categoryId: z.uuid(), articleId: z.uuid().optional() }) }) dto: { categoryId: string; articleId?: string },
  ) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل Word را انتخاب کنید');
    if (!isDocx(file)) throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_FILE', 'فقط فایل docx پذیرفته می‌شود');
    const parsed = await parseWordArticle(file.buffer, fileName(file), (b, type) => this.images.save(b, type));
    const input: ArticleInput = {
      categoryId: dto.categoryId,
      title: parsed.title,
      summary: parsed.summary,
      sections: parsed.sections,
      keywords: parsed.keywords,
      changeNote: `ورود از Word: ${file.originalname}`,
    };
    const article = dto.articleId
      ? await this.svc.updateArticle(dto.articleId, input, this.actor(auth, req))
      : await this.svc.createArticle(input, this.actor(auth, req));
    return { article, warnings: parsed.warnings };
  }

  /**
   * Bulk Word import (DEC-084, ~3000 files): up to DOCX_BULK_MAX files per request, all
   * into one category as drafts. A file whose title already exists in the category is
   * skipped or updated (`onDuplicate`). One bad file never stops the batch.
   * A picture (algorithm or approach chart as png, jpg, gif, webp) becomes an article
   * that shows the picture, titled by its file name until an editor renames it.
   */
  @Post('articles/import-docx-bulk')
  @UseInterceptors(FilesInterceptor('files', DOCX_BULK_MAX, { limits: { fileSize: 25 * 1024 * 1024, files: DOCX_BULK_MAX } }))
  async importDocxBulk(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Body({ schema: bulkSchema }) dto: z.infer<typeof bulkSchema>,
  ) {
    if (!files?.length) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل‌های Word را انتخاب کنید');
    const results: { file: string; status: 'created' | 'updated' | 'skipped' | 'failed'; articleId?: string; title?: string; warnings: string[]; error?: string }[] = [];
    for (const file of files) {
      const name = fileName(file);
      try {
        const picture = imageType(file);
        if (!picture && !isDocx(file)) throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_FILE', 'فقط فایل docx یا تصویر پذیرفته می‌شود');
        const parsed = picture ? await this.pictureArticle(file.buffer, picture, name) : await parseWordArticle(file.buffer, name, (b, type) => this.images.save(b, type));
        const existing = await this.svc.findByTitle(dto.categoryId, parsed.title);
        if (existing && dto.onDuplicate === 'skip') {
          results.push({ file: name, status: 'skipped', articleId: existing, title: parsed.title, warnings: ['مطلبی با همین عنوان در این دسته هست'] });
          continue;
        }
        const input: ArticleInput = { categoryId: dto.categoryId, title: parsed.title, summary: parsed.summary, sections: parsed.sections, keywords: parsed.keywords, changeNote: `ورود گروهی: ${name}` };
        const article = existing ? await this.svc.updateArticle(existing, input, this.actor(auth, req)) : await this.svc.createArticle(input, this.actor(auth, req));
        results.push({ file: name, status: existing ? 'updated' : 'created', articleId: (article as { id: string }).id, title: parsed.title, warnings: parsed.warnings });
      } catch (e) {
        if (e instanceof ApiError && e.getStatus() === HttpStatus.NOT_FOUND) throw e; // bad category: the whole batch is wrong
        results.push({ file: name, status: 'failed', warnings: [], error: e instanceof ApiError ? String((e.getResponse() as { message?: string }).message ?? e.message) : 'فایل خوانده نشد' });
      }
    }
    const count = (s: string) => results.filter((r) => r.status === s).length;
    return { created: count('created'), updated: count('updated'), skipped: count('skipped'), failed: count('failed'), results };
  }

  private async pictureArticle(bytes: Buffer, type: string, name: string): Promise<ParsedArticle> {
    const url = await this.images.save(bytes, type);
    const title = imageTitle(name);
    return {
      title,
      summary: null,
      sections: [{ heading: 'تصویر', html: `<p><img src="${url}" alt="" /></p>` }],
      keywords: [],
      warnings: ['عنوان از نام فایل تصویر آمد؛ در پنل اصلاح کنید'],
    };
  }

  /** Short entries from Excel, one row each (medical dictionary). dryRun=true only checks. */
  @Post('articles/import-excel')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  importExcel(@CurrentAuth() auth: AuthContext, @Req() req: Request, @UploadedFile() file: Express.Multer.File | undefined, @Body({ schema: excelSchema }) dto: z.infer<typeof excelSchema>) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل اکسل را انتخاب کنید');
    return this.svc.importArticlesExcel(file.buffer, { categoryId: dto.categoryId, onDuplicate: dto.onDuplicate, dryRun: dto.dryRun === 'true' }, this.actor(auth, req));
  }
}
