import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiError } from '../../common/errors.js';
import type { Request } from 'express';
import { z } from 'zod';
import { clientIp } from '../../common/request-info.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { AccessService } from '../common-access.js';
import { AdminExamsService } from './admin-exams.service.js';
import {
  type AnswerDto,
  answerSchema,
  type ExamInput,
  examSchema,
  lessonSchema,
  progressSchema,
  type QuestionInput,
  questionSchema,
  type QuestionStatusInput,
  questionStatusSchema,
  type StartAttemptDto,
  startAttemptSchema,
} from './exams.schemas.js';
import { SettingsService } from '../settings/settings.service.js';
import { ExamsService } from './exams.service.js';

const excelImportSchema = z.object({
  examId: z.uuid().optional(),
  lessonId: z.uuid().optional(),
  isPublished: z.enum(['true', 'false']).default('false'),
  dryRun: z.enum(['true', 'false']).default('false'),
});

@Controller()
export class ExamsController {
  constructor(
    private readonly exams: ExamsService,
    private readonly access: AccessService,
    private readonly settings: SettingsService,
  ) {}

  @Get('exams')
  list() {
    return this.exams.listExams();
  }

  @Get('exams/builder-options')
  builderOptions() {
    return this.exams.builderOptions();
  }

  @Post('exam-attempts')
  async start(@CurrentAuth() auth: AuthContext, @Body({ schema: startAttemptSchema }) dto: StartAttemptDto) {
    // EXAM-01: taking an exam is free unless the owner changes it; the explanation stays for subscribers.
    if (!(await this.settings.get()).examsFreeToTake) await this.access.requireActive(auth.userId);
    return this.exams.start(auth.userId, dto);
  }

  @Get('exam-attempts')
  attempts(@CurrentAuth() auth: AuthContext) {
    return this.exams.listAttempts(auth.userId);
  }

  @Get('exam-attempts/:id')
  attempt(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.exams.getAttempt(auth.userId, id);
  }

  @Get('exam-attempts/:id/questions/:position')
  question(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Param('position', { schema: z.coerce.number().int().min(0) }) position: number,
  ) {
    return this.exams.getQuestion(auth.userId, id, position);
  }

  @Post('exam-attempts/:id/answers')
  @HttpCode(HttpStatus.OK)
  answer(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: answerSchema }) dto: AnswerDto) {
    return this.exams.answer(auth.userId, id, dto);
  }

  @Post('exam-attempts/:id/progress')
  @HttpCode(HttpStatus.OK)
  progress(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: progressSchema }) dto: z.infer<typeof progressSchema>,
  ) {
    return this.exams.saveProgress(auth.userId, id, dto.currentPosition, dto.elapsedSeconds);
  }

  @Post('exam-attempts/:id/submit')
  @HttpCode(HttpStatus.OK)
  submit(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.exams.submit(auth.userId, id);
  }
}

const listQuestionsSchema = z.object({
  examId: z.uuid().optional(),
  lessonId: z.uuid().optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

@Controller('admin')
@Roles('content_admin')
export class AdminExamsController {
  constructor(private readonly svc: AdminExamsService) {}

  private actor(auth: AuthContext, req: Request) {
    return { userId: auth.userId, ip: clientIp(req) };
  }

  @Post('lessons')
  lesson(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: lessonSchema }) dto: z.infer<typeof lessonSchema>) {
    return this.svc.createLesson(dto.title, dto.sortOrder, this.actor(auth, req));
  }

  @Get('exams')
  exams() {
    return this.svc.listExams();
  }

  @Post('exams')
  createExam(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: examSchema }) dto: ExamInput) {
    return this.svc.createExam(dto, this.actor(auth, req));
  }

  @Put('exams/:id')
  updateExam(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: examSchema }) dto: ExamInput) {
    return this.svc.updateExam(id, dto, this.actor(auth, req));
  }

  /** ADM-01: questions from an .xlsx (columns in docs/engineering/exams.md). dryRun=true only checks. */
  @Post('questions/import-excel')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  importExcel(@CurrentAuth() auth: AuthContext, @Req() req: Request, @UploadedFile() file: Express.Multer.File | undefined, @Body({ schema: excelImportSchema }) dto: z.infer<typeof excelImportSchema>) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل اکسل را انتخاب کنید');
    return this.svc.importQuestionsExcel(file.buffer, { examId: dto.examId, lessonId: dto.lessonId, isPublished: dto.isPublished === 'true', dryRun: dto.dryRun === 'true' }, this.actor(auth, req));
  }

  /** Questions from a Word file; problems are listed and left out. dryRun=true only checks. Always unpublished. */
  @Post('questions/import-word')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024, files: 1 } }))
  importWord(@CurrentAuth() auth: AuthContext, @Req() req: Request, @UploadedFile() file: Express.Multer.File | undefined, @Body({ schema: excelImportSchema }) dto: z.infer<typeof excelImportSchema>) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل Word را انتخاب کنید');
    return this.svc.importQuestionsWord(file.buffer, { examId: dto.examId, lessonId: dto.lessonId, dryRun: dto.dryRun === 'true' }, this.actor(auth, req));
  }

  @Post('questions/status')
  @HttpCode(HttpStatus.OK)
  setPublished(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: questionStatusSchema }) dto: QuestionStatusInput) {
    return this.svc.setPublished(dto, this.actor(auth, req));
  }

  @Get('questions')
  questions(@Query({ schema: listQuestionsSchema }) q: z.infer<typeof listQuestionsSchema>) {
    return this.svc.listQuestions(q);
  }

  @Get('questions/:id')
  question(@Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.getQuestion(id);
  }

  @Post('questions')
  createQuestion(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: questionSchema }) dto: QuestionInput) {
    return this.svc.createQuestion(dto, this.actor(auth, req));
  }

  @Put('questions/:id')
  updateQuestion(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: questionSchema }) dto: QuestionInput,
  ) {
    return this.svc.updateQuestion(id, dto, this.actor(auth, req));
  }

  @Delete('questions/:id')
  deleteQuestion(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.deleteQuestion(id, this.actor(auth, req));
  }
}
