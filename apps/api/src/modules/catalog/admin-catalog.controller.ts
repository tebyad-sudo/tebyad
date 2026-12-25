import { tmpdir } from 'node:os';
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { diskStorage } from 'multer';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import {
  adminListQuery,
  bookLinkSchema,
  type EpisodeInput,
  episodeSchema,
  gallerySchema,
  grantSchema,
  type ProductCreate,
  productCreateSchema,
  type ProductUpdate,
  productUpdateSchema,
} from './admin-catalog.schemas.js';
import { AdminCatalogService } from './admin-catalog.service.js';

const MB = 1024 * 1024;
/** Large files stream to a temp file, never into memory. */
const upload = (maxMb: number) => FileInterceptor('file', { storage: diskStorage({ destination: tmpdir() }), limits: { fileSize: maxMb * MB, files: 1 } });
const required = (f: Express.Multer.File | undefined) => {
  if (!f) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل را انتخاب کنید');
  return f;
};
const idParam = { schema: z.uuid() };

/**
 * Catalog admin (DEC-066): courses, Tebtube channels, podcasts, books and decks.
 * Content admins manage everything here; finance admins may also change prices.
 */
@Controller('admin/catalog/products')
@Roles('content_admin', 'finance_admin')
export class AdminCatalogController {
  constructor(private readonly svc: AdminCatalogService) {}

  private actor(auth: AuthContext, req: Request) {
    return { userId: auth.userId, ip: clientIp(req) };
  }

  @Get()
  list(@Query({ schema: adminListQuery }) q: z.infer<typeof adminListQuery>) {
    return this.svc.list(q);
  }

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: productCreateSchema }) dto: ProductCreate) {
    return this.svc.create(dto, this.actor(auth, req));
  }

  @Get(':id')
  get(@Param('id', idParam) id: string) {
    return this.svc.get(id);
  }

  @Put(':id')
  update(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @Body({ schema: productUpdateSchema }) dto: ProductUpdate) {
    return this.svc.update(id, dto, this.actor(auth, req));
  }

  @Delete(':id')
  remove(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string) {
    return this.svc.remove(id, this.actor(auth, req));
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  restore(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string) {
    return this.svc.restore(id, this.actor(auth, req));
  }

  @Post(':id/cover')
  @UseInterceptors(upload(5))
  cover(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.svc.setCover(id, required(file), this.actor(auth, req));
  }

  @Post(':id/gallery')
  @UseInterceptors(upload(5))
  galleryAdd(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.svc.addGalleryImage(id, required(file), this.actor(auth, req));
  }

  /** Reorder or remove gallery images. */
  @Put(':id/gallery')
  gallerySet(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @Body({ schema: gallerySchema }) dto: z.infer<typeof gallerySchema>) {
    return this.svc.setGallery(id, dto.gallery, this.actor(auth, req));
  }

  @Put(':id/book-file')
  @UseInterceptors(upload(200))
  bookFile(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown) {
    if (file) return this.svc.setBookFile(id, { file }, this.actor(auth, req));
    const parsed = bookLinkSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_OR_LINK_REQUIRED', 'فایل PDF/EPUB بارگذاری کنید یا نشانی https بدهید');
    return this.svc.setBookFile(id, { fileUrl: parsed.data.fileUrl }, this.actor(auth, req));
  }

  @Put(':id/book-preview')
  @UseInterceptors(upload(50))
  bookPreview(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.svc.setBookPreview(id, required(file), this.actor(auth, req));
  }

  @Post(':id/episodes')
  @UseInterceptors(upload(300))
  episodeAdd(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Param('id', idParam) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body({ schema: episodeSchema }) dto: EpisodeInput,
  ) {
    return this.svc.addEpisode(id, dto, file, this.actor(auth, req));
  }

  @Put(':id/episodes/:episodeId')
  @UseInterceptors(upload(300))
  episodeUpdate(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Param('id', idParam) id: string,
    @Param('episodeId', idParam) episodeId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body({ schema: episodeSchema }) dto: EpisodeInput,
  ) {
    return this.svc.updateEpisode(id, episodeId, dto, file, this.actor(auth, req));
  }

  @Delete(':id/episodes/:episodeId')
  episodeRemove(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @Param('episodeId', idParam) episodeId: string) {
    return this.svc.removeEpisode(id, episodeId, this.actor(auth, req));
  }

  @Post(':id/grants')
  @HttpCode(HttpStatus.OK)
  grant(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @Body({ schema: grantSchema }) dto: z.infer<typeof grantSchema>) {
    return this.svc.grant(id, dto.userId, dto.days, this.actor(auth, req));
  }

  @Delete(':id/grants/:userId')
  revoke(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', idParam) id: string, @Param('userId', idParam) userId: string) {
    return this.svc.revoke(id, userId, this.actor(auth, req));
  }
}
