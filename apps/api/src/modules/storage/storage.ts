import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, normalize, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import type { Response } from 'express';
import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';

/**
 * Sends a stored file. A read error (disk, file removed meanwhile) ends the request instead of
 * crashing the process, and a client that goes away does not leave the file open.
 */
export function pipeStored(stream: Readable, res: Response): void {
  stream.on('error', (e) => {
    new Logger('Storage').error(`read failed: ${e.message}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    for (const h of ['Content-Length', 'Content-Range', 'Content-Type', 'Content-Disposition', 'Cache-Control', 'Accept-Ranges']) res.removeHeader(h);
    res.status(500).json({ statusCode: 500, code: 'MEDIA_READ_FAILED', message: 'خواندن فایل انجام نشد. دوباره تلاش کنید' });
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

/**
 * File storage behind an interface (AGENTS.md rule 7). Today: local disk (a Docker
 * volume, backed up with the rest). Later an S3-compatible store can implement the
 * same class without touching callers.
 *
 * Keys are relative, slash-separated paths such as `flashcards/<deckId>/<hash>.png`.
 */
export abstract class StorageProvider {
  abstract put(key: string, data: Uint8Array): Promise<void>;
  /**
   * null when the object does not exist. `range` (inclusive byte offsets, already
   * clamped by the caller) streams only that part; `size` is always the full size.
   */
  abstract open(key: string, range?: { start: number; end: number }): Promise<{ stream: Readable; size: number } | null>;
  /** Size in bytes, or null when the object does not exist. */
  abstract size(key: string): Promise<number | null>;
  abstract removePrefix(prefix: string): Promise<void>;
  /** Moves a local temporary file into storage (large uploads never sit in memory). */
  abstract putFile(key: string, localPath: string): Promise<void>;
  /** Copies every file of a local folder under `prefix/` (HLS output). */
  abstract putDir(prefix: string, localDir: string): Promise<void>;
  /** A local path to read the object from (downloads it first for remote stores). */
  abstract localPath(key: string): Promise<string>;
}

const SAFE_KEY = /^[a-z0-9][a-z0-9/_.-]*$/i;

@Injectable()
export class LocalDiskStorage extends StorageProvider {
  private readonly root: string;

  constructor(@Inject(ENV) env: Env) {
    super();
    this.root = resolve(env.STORAGE_DIR);
  }

  /** Refuses keys that could escape the storage root. */
  private path(key: string): string {
    if (!SAFE_KEY.test(key) || key.includes('..')) throw new Error(`unsafe storage key: ${key}`);
    const full = normalize(resolve(this.root, key));
    if (!full.startsWith(this.root + sep)) throw new Error(`unsafe storage key: ${key}`);
    return full;
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    const full = this.path(key);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, data);
  }

  async open(key: string, range?: { start: number; end: number }) {
    const full = this.path(key);
    const size = await this.size(key);
    if (size === null) return null;
    return { stream: range ? createReadStream(full, { start: range.start, end: range.end }) : createReadStream(full), size };
  }

  async size(key: string): Promise<number | null> {
    try {
      const s = await stat(this.path(key));
      return s.isFile() ? s.size : null;
    } catch {
      return null;
    }
  }

  async putFile(key: string, localPath: string): Promise<void> {
    const full = this.path(key);
    await mkdir(dirname(full), { recursive: true });
    try {
      await rename(localPath, full);
    } catch {
      // different filesystem (tmp on another volume)
      await copyFile(localPath, full);
      await rm(localPath, { force: true });
    }
  }

  async putDir(prefix: string, localDir: string): Promise<void> {
    for (const name of await readdir(localDir)) {
      await this.putFile(`${prefix.replace(/\/+$/, '')}/${name}`, resolve(localDir, name));
    }
  }

  async localPath(key: string): Promise<string> {
    return this.path(key);
  }

  async removePrefix(prefix: string): Promise<void> {
    await rm(this.path(prefix.replace(/\/+$/, '')), { recursive: true, force: true });
  }
}

@Global()
@Module({ providers: [{ provide: StorageProvider, useClass: LocalDiskStorage }], exports: [StorageProvider] })
export class StorageModule {}
