import { tmpdir } from 'node:os';
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { diskStorage } from 'multer';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { type AuthContext, CurrentAuth, Public } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { pipeStored, StorageProvider } from '../storage/storage.js';
import { AdminCoursesService } from './admin-courses.service.js';
import {
  type ChapterPatch,
  chapterPatchSchema,
  chapterSchema,
  type CourseInput,
  courseSchema,
  enrollSchema,
  progressSchema,
  type QuizInput,
  quizSchema,
  quizSubmitSchema,
  videoMetaSchema,
  type VideoPatch,
  videoPatchSchema,
} from './courses.schemas.js';
import { CoursesService } from './courses.service.js';
import { KEY_URI, videoKeys } from './video-transcoder.js';

@Controller()
export class CoursesController {
  constructor(
    private readonly svc: CoursesService,
    private readonly storage: StorageProvider,
  ) {}

  @Get('courses')
  list() {
    return this.svc.list();
  }

  @Get('courses/:slug')
  detail(@CurrentAuth() auth: AuthContext, @Param('slug', { schema: z.string().regex(/^[a-z0-9-]{2,80}$/) }) slug: string) {
    return this.svc.detail(auth.userId, slug);
  }

  @Post('videos/:id/playback')
  @HttpCode(HttpStatus.OK)
  playback(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.playback(auth.userId, id);
  }

  @Post('videos/:id/progress')
  @HttpCode(HttpStatus.OK)
  progress(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: progressSchema }) dto: z.infer<typeof progressSchema>) {
    return this.svc.progress(auth.userId, id, dto);
  }

  @Get('quizzes/:id')
  quiz(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.quiz(auth.userId, id);
  }

  @Post('quizzes/:id/attempts')
  submitQuiz(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: quizSubmitSchema }) dto: z.infer<typeof quizSubmitSchema>) {
    return this.svc.submitQuiz(auth.userId, id, dto.answers);
  }

  @Get('courses/:id/certificate')
  certificate(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.certificateStatus(auth.userId, id);
  }

  @Post('courses/:id/certificate')
  issue(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.issueCertificate(auth.userId, id);
  }

  @Get('certificates/:id/pdf')
  async pdf(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Res() res: Response) {
    const obj = await this.storage.open(await this.svc.certificatePdfKey(auth.userId, id));
    if (!obj) throw new ApiError(HttpStatus.NOT_FOUND, 'CERTIFICATE_PDF_NOT_FOUND', 'فایل گواهی آماده نیست');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="certificate.pdf"');
    pipeStored(obj.stream, res);
  }

  @Public()
  @Get('certificates/verify/:serial')
  verify(@Param('serial', { schema: z.string().regex(/^TB-\d{4}-[A-F0-9]{10}$/) }) serial: string) {
    return this.svc.verify(serial);
  }

  /**
   * HLS files. Public route (players do not send our auth header), protected by the
   * signed, expiring token in the path. Playlists and segments only; the AES key is
   * served from outside the HLS folder.
   */
  @Public()
  @Get('media/hls/:videoId/:token/:file')
  async hls(
    @Param('videoId', { schema: z.uuid() }) videoId: string,
    @Param('token', { schema: z.string().max(200) }) token: string,
    @Param('file', { schema: z.string().regex(/^(master\.m3u8|v\d{1,2}\.m3u8|v\d{1,2}_\d{4,5}\.ts|enc\.key)$/) }) file: string,
    @Res() res: Response,
  ) {
    if (!this.svc.verifyToken(videoId, token)) throw new ApiError(HttpStatus.FORBIDDEN, 'PLAYBACK_EXPIRED', 'لینک پخش منقضی شده است');
    const key = file === KEY_URI ? videoKeys.aesKey(videoId) : videoKeys.hlsFile(videoId, file);
    const obj = await this.storage.open(key);
    if (!obj) throw new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');
    const type = file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : file.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream';
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', String(obj.size));
    res.setHeader('Cache-Control', 'private, no-store');
    pipeStored(obj.stream, res);
  }
}

@Controller('admin/courses')
@Roles('content_admin')
export class AdminCoursesController {
  constructor(private readonly svc: AdminCoursesService) {}

  private actor(auth: AuthContext, req: Request) {
    return { userId: auth.userId, ip: clientIp(req) };
  }

  @Get()
  list() {
    return this.svc.list();
  }

  @Get(':id')
  get(@Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.get(id);
  }

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: courseSchema }) dto: CourseInput) {
    return this.svc.create(dto, this.actor(auth, req));
  }

  @Put(':id')
  update(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: courseSchema }) dto: CourseInput) {
    return this.svc.update(id, dto, this.actor(auth, req));
  }

  @Post(':id/chapters')
  chapter(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: chapterSchema }) dto: z.infer<typeof chapterSchema>) {
    return this.svc.addChapter(id, dto.title, dto.sortOrder, this.actor(auth, req));
  }

  /** Large upload streamed to a temp file (never buffered in memory), then moved into storage. */
  @Post('videos')
  @UseInterceptors(FileInterceptor('file', { storage: diskStorage({ destination: tmpdir() }), limits: { fileSize: 8 * 1024 * 1024 * 1024, files: 1 } }))
  async video(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body({ schema: videoMetaSchema }) dto: z.infer<typeof videoMetaSchema>,
  ) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل ویدیو را انتخاب کنید');
    if (!file.mimetype.startsWith('video/') && !/\.(mp4|mkv|mov|webm|avi)$/i.test(file.originalname)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_FILE', 'فقط فایل ویدیو پذیرفته می‌شود');
    }
    return this.svc.addVideo(dto, { path: file.path, originalname: file.originalname }, this.actor(auth, req));
  }

  /** Thumbnail of a video (jpg, png, webp, gif; up to 5 MB). */
  @Post('videos/:id/poster')
  @UseInterceptors(FileInterceptor('file', { storage: diskStorage({ destination: tmpdir() }), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  poster(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل تصویر را انتخاب کنید');
    return this.svc.setPoster(id, { path: file.path, originalname: file.originalname }, this.actor(auth, req));
  }

  @Patch('chapters/:id')
  updateChapter(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: chapterPatchSchema }) dto: ChapterPatch) {
    return this.svc.updateChapter(id, dto, this.actor(auth, req));
  }

  @Delete('chapters/:id')
  deleteChapter(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.deleteChapter(id, this.actor(auth, req));
  }

  @Patch('videos/:id')
  updateVideo(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: videoPatchSchema }) dto: VideoPatch) {
    return this.svc.updateVideo(id, dto, this.actor(auth, req));
  }

  @Delete('videos/:id')
  deleteVideo(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.deleteVideo(id, this.actor(auth, req));
  }

  @Post('videos/:id/transcode')
  @HttpCode(HttpStatus.ACCEPTED)
  retranscode(@Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.retranscode(id);
  }

  @Post(':id/quizzes')
  quiz(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: quizSchema }) dto: QuizInput) {
    return this.svc.addQuiz(id, dto, this.actor(auth, req));
  }

  @Post(':id/enrollments')
  enroll(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: enrollSchema }) dto: z.infer<typeof enrollSchema>) {
    return this.svc.enroll(id, dto.userId, this.actor(auth, req));
  }
}
