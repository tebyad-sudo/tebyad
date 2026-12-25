import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import type {} from 'multer';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { AccessService } from '../common-access.js';
import { pipeStored, StorageProvider } from '../storage/storage.js';
import { AdminFlashcardsService, mediaKey } from './admin-flashcards.service.js';
import {
  cardsPageQuerySchema,
  type DeckUpdate,
  deckUpdateSchema,
  importBodySchema,
  type ReviewBatch,
  reviewBatchSchema,
  sinceQuerySchema,
  studyQuerySchema,
} from './flashcards.schemas.js';
import { FlashcardsService } from './flashcards.service.js';

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};
const MEDIA_FILE = /^[a-f0-9]{32}\.(jpg|png|gif|webp|mp3|ogg|m4a|wav)$/;

@Controller('flashcards')
export class FlashcardsController {
  constructor(
    private readonly svc: FlashcardsService,
    private readonly access: AccessService,
    private readonly storage: StorageProvider,
  ) {}

  /** Shelves of decks (e.g. by field of study), as arranged in the previous system. */
  @Get('groups')
  groups() {
    return this.svc.listGroups();
  }

  @Get('decks')
  decks(@CurrentAuth() auth: AuthContext) {
    return this.svc.listDecks(auth.userId);
  }

  /** «میز مطالعه» with both progress bars per deck. */
  @Get('desk')
  desk(@CurrentAuth() auth: AuthContext) {
    return this.svc.desk(auth.userId);
  }

  /** Interleaved session over all desk decks. */
  @Get('desk/study')
  studyDesk(@CurrentAuth() auth: AuthContext, @Query({ schema: studyQuerySchema }) q: z.infer<typeof studyQuerySchema>) {
    return this.svc.studyDesk(auth.userId, q.limit, q.newLimit);
  }

  @Put('desk/:deckId')
  addToDesk(@CurrentAuth() auth: AuthContext, @Param('deckId', { schema: z.uuid() }) deckId: string) {
    return this.svc.addToDesk(auth.userId, deckId);
  }

  @Delete('desk/:deckId')
  removeFromDesk(@CurrentAuth() auth: AuthContext, @Param('deckId', { schema: z.uuid() }) deckId: string) {
    return this.svc.removeFromDesk(auth.userId, deckId);
  }

  @Get('decks/:id/study')
  async study(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: studyQuerySchema }) q: z.infer<typeof studyQuerySchema>,
  ) {
    await this.access.requireProduct(auth.userId, id);
    return this.svc.study(auth.userId, id, q.limit, q.newLimit);
  }

  /** Offline download, page by page. */
  @Get('decks/:id/cards')
  async cards(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: cardsPageQuerySchema }) q: z.infer<typeof cardsPageQuerySchema>,
  ) {
    await this.access.requireProduct(auth.userId, id);
    return this.svc.cardsPage(auth.userId, id, q.after, q.limit);
  }

  @Get('states')
  states(@CurrentAuth() auth: AuthContext, @Query({ schema: sinceQuerySchema }) q: z.infer<typeof sinceQuerySchema>) {
    return this.svc.statesSince(auth.userId, new Date(q.since));
  }

  @Post('reviews')
  @HttpCode(HttpStatus.OK)
  async reviews(@CurrentAuth() auth: AuthContext, @Body({ schema: reviewBatchSchema }) dto: ReviewBatch) {
    return this.svc.syncReviews(auth.userId, dto);
  }

  /** Card images/audio. Logged-in only; file names are content hashes so they cache forever. */
  @Get('media/:deckId/:file')
  async media(
    @Param('deckId', { schema: z.uuid() }) deckId: string,
    @Param('file', { schema: z.string().regex(MEDIA_FILE) }) file: string,
    @Res() res: Response,
  ) {
    const obj = await this.storage.open(mediaKey(deckId, file));
    if (!obj) throw new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');
    res.setHeader('Content-Type', MIME[file.split('.').pop()!]!);
    res.setHeader('Content-Length', String(obj.size));
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    pipeStored(obj.stream, res);
  }
}

const excelImportSchema = importBodySchema.extend({ dryRun: z.enum(['true', 'false']).default('false'), skipInvalid: z.enum(['true', 'false']).default('false') });

@Controller('admin/flashcards')
@Roles('content_admin')
export class AdminFlashcardsController {
  constructor(private readonly svc: AdminFlashcardsService) {}

  @Get('decks')
  decks() {
    return this.svc.listDecks();
  }

  @Put('decks/:id')
  update(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: deckUpdateSchema }) dto: DeckUpdate) {
    return this.svc.updateDeck(id, dto, { userId: auth.userId, ip: clientIp(req) });
  }

  /** ADM-01: cards from an .xlsx (front, back, chapter, id). dryRun=true only checks. */
  @Post('import-excel')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  importExcel(@CurrentAuth() auth: AuthContext, @Req() req: Request, @UploadedFile() file: Express.Multer.File | undefined, @Body({ schema: excelImportSchema }) dto: z.infer<typeof excelImportSchema>) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل اکسل را انتخاب کنید');
    return this.svc.importExcel(file.buffer, { deckId: dto.deckId, title: dto.title, dryRun: dto.dryRun === 'true', skipInvalid: dto.skipInvalid === 'true' }, { userId: auth.userId, ip: clientIp(req) });
  }

  @Post('import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 200 * 1024 * 1024, files: 1 } }))
  async import(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body({ schema: importBodySchema }) dto: z.infer<typeof importBodySchema>,
  ) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'فایل apkg را انتخاب کنید');
    const isZip = file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (!isZip || !file.originalname.toLowerCase().endsWith('.apkg')) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_FILE', 'فقط فایل apkg پذیرفته می‌شود');
    }
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
    return this.svc.importApkg({ buffer: file.buffer, originalname: name }, dto, { userId: auth.userId, ip: clientIp(req) });
  }
}
