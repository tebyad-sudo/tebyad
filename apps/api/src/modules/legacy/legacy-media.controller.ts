import { Controller, Get, HttpStatus, Module, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError } from '../../common/errors.js';
import { legacyMediaPath, legacyStorageKey } from '../../legacy/mapping.js';
import { StorageProvider } from '../storage/storage.js';

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
};

/**
 * Files carried over from the previous server (card pictures, order images,
 * covers), copied into storage by `pnpm --filter api legacy:media`.
 * Logged-in users only. Videos are not served here: they are transcoded to HLS.
 */
@Controller('media/legacy')
export class LegacyMediaController {
  constructor(private readonly storage: StorageProvider) {}

  @Get('*path')
  async file(@Param('path') segments: string[] | string, @Res() res: Response) {
    const raw = Array.isArray(segments) ? segments.join('/') : segments;
    const path = legacyMediaPath(`/${raw}`);
    const ext = path?.split('.').pop()?.toLowerCase() ?? '';
    const type = MIME[ext];
    if (!path || !type) throw new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');
    const obj = await this.storage.open(legacyStorageKey(path));
    if (!obj) throw new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', String(obj.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // SVG can carry scripts: never render it as a page.
    if (ext === 'svg') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=86400');
    obj.stream.pipe(res);
  }
}

@Module({ controllers: [LegacyMediaController] })
export class LegacyModule {}
