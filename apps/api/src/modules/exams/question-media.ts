import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Body, Controller, Delete, Get, HttpStatus, Injectable, Param, Post, Put, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { diskStorage } from 'multer';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { questions } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { type FileType, fileOf, hashedName, PRODUCT_FILE, sendStored, sha256Hex } from '../catalog/product-files.js';
import { StorageProvider } from '../storage/storage.js';
import { ExamsService } from './exams.service.js';
import { explanationMediaUrls, type MediaCols } from './question-media-urls.js';

/**
 * Explanation parts besides text (reference §5.4: text, picture, video, voice).
 * Files live at `questions/<id>/<hash>`; every URL goes through the same
 * subscription rule as the explanation text (EXAM-01).
 */
const MB = 1024 * 1024;
const upload = (maxMb: number) => FileInterceptor('file', { storage: diskStorage({ destination: tmpdir() }), limits: { fileSize: maxMb * MB, files: 1 } });
const key = (id: string, file: string) => `questions/${id}/${file}`;
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');

export const explanationVideoSchema = z.object({
  url: z.url().max(2000).refine((u) => u.startsWith('https://'), 'فقط لینک https').nullable(),
});
const partSchema = z.enum(['image', 'audio', 'video']);

@Injectable()
export class QuestionMediaService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly storage: StorageProvider,
    private readonly audit: AuditService,
  ) {}

  async row(id: string, publishedOnly = false) {
    const [q] = await this.db
      .select({ id: questions.id, explanationImageKey: questions.explanationImageKey, explanationAudioKey: questions.explanationAudioKey, explanationVideoUrl: questions.explanationVideoUrl })
      .from(questions)
      .where(publishedOnly ? and(eq(questions.id, id), eq(questions.isPublished, true)) : eq(questions.id, id));
    if (!q) throw publishedOnly ? notFound() : new ApiError(HttpStatus.NOT_FOUND, 'QUESTION_NOT_FOUND', 'سؤال پیدا نشد');
    return q;
  }

  private async save(id: string, set: Partial<Omit<MediaCols, 'id'>>, actor: { userId: string; ip: string | null }) {
    await this.db.update(questions).set({ ...set, updatedAt: new Date() }).where(eq(questions.id, id));
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'question.explanation_media', entityType: 'question', entityId: id, after: set });
    return explanationMediaUrls(await this.row(id));
  }

  async upload(id: string, part: 'image' | 'audio', file: Express.Multer.File, actor: { userId: string; ip: string | null }) {
    await this.row(id);
    let k: string;
    try {
      const data = file.buffer ?? (await readFile(file.path));
      k = key(id, hashedName(part as FileType, file.originalname, sha256Hex(data)));
      if (file.path) await this.storage.putFile(k, file.path);
      else await this.storage.put(k, data);
    } finally {
      if (file.path) await rm(file.path, { force: true });
    }
    return this.save(id, part === 'image' ? { explanationImageKey: k } : { explanationAudioKey: k }, actor);
  }

  async setVideo(id: string, url: string | null, actor: { userId: string; ip: string | null }) {
    await this.row(id);
    return this.save(id, { explanationVideoUrl: url }, actor);
  }

  async remove(id: string, part: 'image' | 'audio' | 'video', actor: { userId: string; ip: string | null }) {
    await this.row(id);
    const set = part === 'image' ? { explanationImageKey: null } : part === 'audio' ? { explanationAudioKey: null } : { explanationVideoUrl: null };
    return this.save(id, set, actor);
  }
}

@Controller('admin/questions/:id/explanation')
@Roles('content_admin')
export class AdminQuestionMediaController {
  constructor(private readonly svc: QuestionMediaService) {}

  private actor(auth: AuthContext, req: Request) {
    return { userId: auth.userId, ip: clientIp(req) };
  }

  private required(f: Express.Multer.File | undefined) {
    if (!f) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل ارسال نشد');
    return f;
  }

  @Post('image')
  @UseInterceptors(upload(5))
  image(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.svc.upload(id, 'image', this.required(file), this.actor(auth, req));
  }

  @Post('audio')
  @UseInterceptors(upload(50))
  audio(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.svc.upload(id, 'audio', this.required(file), this.actor(auth, req));
  }

  @Put('video')
  video(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: explanationVideoSchema }) dto: z.infer<typeof explanationVideoSchema>) {
    return this.svc.setVideo(id, dto.url, this.actor(auth, req));
  }

  @Delete(':part')
  remove(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Param('part', { schema: partSchema }) part: z.infer<typeof partSchema>) {
    return this.svc.remove(id, part, this.actor(auth, req));
  }
}

@Controller('media/questions/:id')
export class QuestionMediaController {
  constructor(
    private readonly svc: QuestionMediaService,
    private readonly exams: ExamsService,
    private readonly storage: StorageProvider,
  ) {}

  private async allowed(userId: string) {
    if (!(await this.exams.explanationAllowed(userId))) {
      throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'SUBSCRIPTION_REQUIRED', 'پاسخ تشریحی برای مشترکان است');
    }
  }

  @Get('video')
  async video(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Res() res: Response) {
    const q = await this.svc.row(id, true);
    if (!q.explanationVideoUrl) throw notFound();
    await this.allowed(auth.userId);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, q.explanationVideoUrl);
  }

  @Get(':file')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Param('file', { schema: z.string().regex(PRODUCT_FILE) }) file: string, @Req() req: Request, @Res() res: Response) {
    const q = await this.svc.row(id, true);
    const k = [q.explanationImageKey, q.explanationAudioKey].find((x) => x && fileOf(x) === file);
    if (!k) throw notFound();
    await this.allowed(auth.userId);
    await sendStored(this.storage, k, res, { rangeHeader: req.headers.range, cache: 'private' });
  }
}
