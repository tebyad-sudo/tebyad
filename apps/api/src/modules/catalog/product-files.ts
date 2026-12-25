import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { HttpStatus } from '@nestjs/common';
import { ApiError } from '../../common/errors.js';
import { pipeStored, StorageProvider } from '../storage/storage.js';

/**
 * Product files (DEC-066). Protected files live at `products/<id>/<hash>.<ext>`
 * and are streamed only after the access check; covers and gallery images live
 * at `products/<id>/public/<hash>.<ext>` and are served to anyone.
 */
export const FILE_TYPES = {
  image: { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' },
  audio: { mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg' },
  book: { pdf: 'application/pdf', epub: 'application/epub+zip' },
} as const;
export type FileType = keyof typeof FILE_TYPES;

const ALL_MIME: Record<string, string> = { ...FILE_TYPES.image, ...FILE_TYPES.audio, ...FILE_TYPES.book };
/** File names are content hashes we generate; nothing else is accepted in URLs. */
export const PRODUCT_FILE = /^[a-f0-9]{32}\.(jpg|jpeg|png|webp|gif|mp3|m4a|ogg|pdf|epub)$/;

export const productFileKey = (productId: string, file: string) => `products/${productId}/${file}`;
export const productPublicKey = (productId: string, file: string) => `products/${productId}/public/${file}`;
export const productFileUrl = (productId: string, file: string) => `/api/media/products/${productId}/${file}`;
export const productPublicUrl = (productId: string, file: string) => `/api/media/products/${productId}/public/${file}`;
/** The API URL that redirects to an external link after the access check. */
export const productLinkUrl = (productId: string, episodeId?: string) =>
  `/api/media/products/${productId}/link${episodeId ? `?episode=${episodeId}` : ''}`;

/** File name part of a storage key. */
export const fileOf = (key: string) => key.slice(key.lastIndexOf('/') + 1);

/** Checks the extension against the allowed type and returns a content-hash file name. */
export function hashedName(type: FileType, originalName: string, sha256: string): string {
  const ext = (originalName.split('.').pop() ?? '').toLowerCase();
  if (!(ext in FILE_TYPES[type])) {
    throw new ApiError(HttpStatus.BAD_REQUEST, 'FILE_TYPE', `نوع فایل مجاز نیست (${Object.keys(FILE_TYPES[type]).join('، ')})`);
  }
  return `${sha256.slice(0, 32)}.${ext}`;
}

export const sha256Hex = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

/** Parses one `bytes=a-b` range; null = whole file. Multi-range requests get the whole file. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === '' && b === '') return 'invalid';
  let start: number;
  let end: number;
  if (a === '') {
    start = Math.max(0, size - Number(b));
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start > end || start >= size) return 'invalid';
  return { start, end };
}

/** Streams a stored file with Range support (audio seeking, large PDFs). */
export async function sendStored(
  storage: StorageProvider,
  key: string,
  res: Response,
  opts: { rangeHeader?: string; cache: 'private' | 'public' },
): Promise<void> {
  const size = await storage.size(key);
  if (size === null) throw new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');
  const range = parseRange(opts.rangeHeader, size);
  if (range === 'invalid') {
    res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
    return;
  }
  const obj = await storage.open(key, range ?? undefined);
  if (!obj) throw new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');
  res.setHeader('Content-Type', ALL_MIME[key.split('.').pop()!] ?? 'application/octet-stream');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // File names are content hashes, so a URL never changes content.
  res.setHeader('Cache-Control', opts.cache === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=86400');
  if (range) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    res.setHeader('Content-Length', String(range.end - range.start + 1));
  } else {
    res.setHeader('Content-Length', String(size));
  }
  pipeStored(obj.stream, res);
}
