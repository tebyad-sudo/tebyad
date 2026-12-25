import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Body, Controller, Get, HttpStatus, Injectable, Param, Post, Put, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { diskStorage } from 'multer';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { clinicalArticles } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthContext, CurrentAuth, Public } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { type FileType, fileOf, hashedName, PRODUCT_FILE, sendStored, sha256Hex } from '../catalog/product-files.js';
import { StorageProvider } from '../storage/storage.js';
import { UsersService } from '../users/users.service.js';
import { articleMedia } from './clinical.service.js';

/**
 * Pictures and explanation audio/video of clinical articles (reference §4.2).
 * Cover and gallery are public (`clinical/<id>/public/<hash>`); the audio file
 * and the external link are given only to users with an active subscription.
 * Text sections stay the offline part (DEC-022); media is online.
 */
const MB = 1024 * 1024;
const upload = (maxMb: number) => FileInterceptor('file', { storage: diskStorage({ destination: tmpdir() }), limits: { fileSize: maxMb * MB, files: 1 } });
const publicKey = (id: string, file: string) => `clinical/${id}/public/${file}`;
const fileKey = (id: string, file: string) => `clinical/${id}/${file}`;
const publicUrl = (id: string, file: string) => `/api/media/clinical/${id}/public/${file}`;
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');
const GALLERY_MAX = 20;

type Upload = Express.Multer.File;
type Actor = { userId: string; ip: string | null };

export const mediaLinkSchema = z.object({
  /** null removes the explanation media. */
  media: z
    .object({
      type: z.enum(['audio', 'video']),
      url: z.url().max(2000).refine((u) => u.startsWith('https://'), 'فقط لینک https'),
    })
    .nullable(),
});
export const gallerySchema = z.object({ gallery: z.array(z.string().max(300)).max(GALLERY_MAX) });

@Injectable()
export class ClinicalMediaService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly storage: StorageProvider,
    private readonly audit: AuditService,
  ) {}

  private async row(id: string) {
    const [a] = await this.db
      .select({ id: clinicalArticles.id, status: clinicalArticles.status, coverPath: clinicalArticles.coverPath, gallery: clinicalArticles.gallery, mediaType: clinicalArticles.mediaType, mediaKey: clinicalArticles.mediaKey, mediaUrl: clinicalArticles.mediaUrl })
      .from(clinicalArticles)
      .where(eq(clinicalArticles.id, id));
    if (!a) throw new ApiError(HttpStatus.NOT_FOUND, 'ARTICLE_NOT_FOUND', 'مطلب پیدا نشد');
    return a;
  }

  private async store(id: string, type: FileType, file: Upload, isPublic: boolean) {
    try {
      const data = file.buffer ?? (await readFile(file.path));
      const name = hashedName(type, file.originalname, sha256Hex(data));
      const key = isPublic ? publicKey(id, name) : fileKey(id, name);
      if (file.path) await this.storage.putFile(key, file.path);
      else await this.storage.put(key, data);
      return { name, key };
    } finally {
      if (file.path) await rm(file.path, { force: true });
    }
  }

  private async log(actor: Actor, id: string, after: unknown) {
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'article.media', entityType: 'clinical_article', entityId: id, after });
  }

  /** Media changes do not bump the article version: offline text is unchanged. */
  async setCover(id: string, file: Upload, actor: Actor) {
    await this.row(id);
    const { name } = await this.store(id, 'image', file, true);
    const coverPath = publicUrl(id, name);
    await this.db.update(clinicalArticles).set({ coverPath }).where(eq(clinicalArticles.id, id));
    await this.log(actor, id, { coverPath });
    return { coverPath };
  }

  async addGalleryImage(id: string, file: Upload, actor: Actor) {
    const a = await this.row(id);
    if (a.gallery.length >= GALLERY_MAX) throw new ApiError(HttpStatus.BAD_REQUEST, 'GALLERY_FULL', `حداکثر ${GALLERY_MAX} تصویر`);
    const { name } = await this.store(id, 'image', file, true);
    const gallery = [...new Set([...a.gallery, publicUrl(id, name)])];
    await this.db.update(clinicalArticles).set({ gallery }).where(eq(clinicalArticles.id, id));
    await this.log(actor, id, { gallery });
    return { gallery };
  }

  /** Reorder or remove; new images only come through upload. */
  async setGallery(id: string, gallery: string[], actor: Actor) {
    const a = await this.row(id);
    const kept = [...new Set(gallery.filter((g) => a.gallery.includes(g)))];
    await this.db.update(clinicalArticles).set({ gallery: kept }).where(eq(clinicalArticles.id, id));
    await this.log(actor, id, { gallery: kept });
    return { gallery: kept };
  }

  async setAudio(id: string, file: Upload, actor: Actor) {
    await this.row(id);
    const { key } = await this.store(id, 'audio', file, false);
    await this.db.update(clinicalArticles).set({ mediaType: 'audio', mediaKey: key, mediaUrl: null }).where(eq(clinicalArticles.id, id));
    await this.log(actor, id, { mediaType: 'audio', mediaKey: key });
    return { media: articleMedia(id, 'audio', key, null) };
  }

  async setLink(id: string, media: z.infer<typeof mediaLinkSchema>['media'], actor: Actor) {
    await this.row(id);
    const set = media ? { mediaType: media.type, mediaKey: null, mediaUrl: media.url } : { mediaType: null, mediaKey: null, mediaUrl: null };
    await this.db.update(clinicalArticles).set(set).where(eq(clinicalArticles.id, id));
    await this.log(actor, id, set);
    return { media: media ? articleMedia(id, media.type, null, media.url) : null };
  }

  /** The published article's media, for the access-checked routes. */
  async published(id: string) {
    const [a] = await this.db
      .select({ mediaKey: clinicalArticles.mediaKey, mediaUrl: clinicalArticles.mediaUrl })
      .from(clinicalArticles)
      .where(and(eq(clinicalArticles.id, id), eq(clinicalArticles.status, 'published')));
    if (!a) throw notFound();
    return a;
  }
}

@Controller('admin/clinical/articles/:id')
@Roles('content_admin')
export class AdminClinicalMediaController {
  constructor(private readonly svc: ClinicalMediaService) {}

  private actor(auth: AuthContext, req: Request): Actor {
    return { userId: auth.userId, ip: clientIp(req) };
  }

  private required(f: Upload | undefined): Upload {
    if (!f) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل ارسال نشد');
    return f;
  }

  @Post('cover')
  @UseInterceptors(upload(5))
  cover(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @UploadedFile() file: Upload | undefined) {
    return this.svc.setCover(id, this.required(file), this.actor(auth, req));
  }

  @Post('gallery')
  @UseInterceptors(upload(5))
  galleryAdd(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @UploadedFile() file: Upload | undefined) {
    return this.svc.addGalleryImage(id, this.required(file), this.actor(auth, req));
  }

  @Put('gallery')
  gallerySet(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: gallerySchema }) dto: z.infer<typeof gallerySchema>) {
    return this.svc.setGallery(id, dto.gallery, this.actor(auth, req));
  }

  /** Explanation audio as a file (mp3, m4a, ogg). */
  @Post('audio')
  @UseInterceptors(upload(100))
  audio(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @UploadedFile() file: Upload | undefined) {
    return this.svc.setAudio(id, this.required(file), this.actor(auth, req));
  }

  /** Explanation audio/video as an https link, or null to remove the media. */
  @Put('media')
  media(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: mediaLinkSchema }) dto: z.infer<typeof mediaLinkSchema>) {
    return this.svc.setLink(id, dto.media, this.actor(auth, req));
  }
}

const INLINE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const inlineKey = (file: string) => `clinical/inline/${file}`;

/**
 * Pictures inside article text (from Word, DEC-084). Content-addressed and shared by
 * all articles, so the same picture in 3000 files is stored once. Public like the
 * gallery: the URL is an unguessable hash; the protected part is the text itself.
 */
@Injectable()
export class ClinicalInlineImages {
  constructor(private readonly storage: StorageProvider) {}

  async save(bytes: Buffer, contentType: string): Promise<string | null> {
    const ext = INLINE_EXT[contentType];
    if (!ext) return null;
    const file = `${sha256Hex(bytes).slice(0, 32)}.${ext}`;
    if ((await this.storage.size(inlineKey(file))) === null) await this.storage.put(inlineKey(file), bytes);
    return `/api/media/clinical-inline/${file}`;
  }
}

@Controller('media/clinical-inline')
export class ClinicalInlineController {
  constructor(private readonly storage: StorageProvider) {}

  @Public()
  @Get(':file')
  async file(@Param('file', { schema: z.string().regex(PRODUCT_FILE) }) file: string, @Req() req: Request, @Res() res: Response) {
    await sendStored(this.storage, inlineKey(file), res, { rangeHeader: req.headers.range, cache: 'public' });
  }
}

@Controller('media/clinical/:id')
export class ClinicalMediaController {
  constructor(
    private readonly svc: ClinicalMediaService,
    private readonly users: UsersService,
    private readonly storage: StorageProvider,
  ) {}

  private async requireActive(userId: string) {
    if (!(await this.users.currentAccess(userId)).active) {
      throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'SUBSCRIPTION_REQUIRED', 'برای این بخش اشتراک فعال لازم است');
    }
  }

  @Public()
  @Get('public/:file')
  async publicFile(@Param('id', { schema: z.uuid() }) id: string, @Param('file', { schema: z.string().regex(PRODUCT_FILE) }) file: string, @Req() req: Request, @Res() res: Response) {
    await sendStored(this.storage, publicKey(id, file), res, { rangeHeader: req.headers.range, cache: 'public' });
  }

  /** 302 to the external media only after the subscription check; the link is never in the page. */
  @Get('link')
  async link(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Res() res: Response) {
    const a = await this.svc.published(id);
    if (!a.mediaUrl) throw notFound();
    await this.requireActive(auth.userId);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, a.mediaUrl);
  }

  @Get(':file')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Param('file', { schema: z.string().regex(PRODUCT_FILE) }) file: string, @Req() req: Request, @Res() res: Response) {
    const a = await this.svc.published(id);
    if (!a.mediaKey || fileOf(a.mediaKey) !== file) throw notFound();
    await this.requireActive(auth.userId);
    await sendStored(this.storage, a.mediaKey, res, { rangeHeader: req.headers.range, cache: 'private' });
  }
}
