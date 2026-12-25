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
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import type {} from 'multer';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { AdminClinicalService } from './admin-clinical.service.js';
import {
  type ArticleInput,
  articleListQuerySchema,
  articleSchema,
  categoryPatchSchema,
  categorySchema,
  type CategoryInput,
  rollbackSchema,
  statusSchema,
} from './admin-clinical.schemas.js';
import { parseWordArticle } from './word-import.js';

const searchGapsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

@Controller('admin/clinical')
@Roles('content_admin')
export class AdminClinicalController {
  constructor(private readonly svc: AdminClinicalService) {}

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
    const isZip = file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (!isZip || (file.mimetype !== DOCX_MIME && !file.originalname.toLowerCase().endsWith('.docx'))) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_FILE', 'فقط فایل docx پذیرفته می‌شود');
    }
    const parsed = await parseWordArticle(file.buffer, Buffer.from(file.originalname, 'latin1').toString('utf8'));
    const input: ArticleInput = {
      categoryId: dto.categoryId,
      title: parsed.title,
      summary: parsed.summary,
      sections: parsed.sections,
      changeNote: `ورود از Word: ${file.originalname}`,
    };
    const article = dto.articleId
      ? await this.svc.updateArticle(dto.articleId, input, this.actor(auth, req))
      : await this.svc.createArticle(input, this.actor(auth, req));
    return { article, warnings: parsed.warnings };
  }
}
