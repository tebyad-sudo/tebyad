import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { courseVideos } from '../../db/schema/index.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import { StorageProvider } from '../storage/storage.js';

export const videoKeys = {
  source: (videoId: string, ext: string) => `videos/${videoId}/source.${ext}`,
  hlsPrefix: (videoId: string) => `videos/${videoId}/hls`,
  hlsFile: (videoId: string, file: string) => `videos/${videoId}/hls/${file}`,
  /** AES-128 key; outside the hls/ folder so it is never served as a plain file. */
  aesKey: (videoId: string) => `videos/${videoId}/enc.key`,
};

/** Name the playlist uses for the key; the media route maps it to videoKeys.aesKey. */
export const KEY_URI = 'enc.key';

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err}`))));
  });
}

/**
 * Turns an uploaded video into encrypted HLS (architecture row 12, DEC-043):
 * one rendition per height in VIDEO_RENDITIONS, 6-second segments, AES-128 with a
 * per-video key that is only served through a signed, short-lived playback link.
 * This is protection against casual copying, not DRM.
 *
 * Runs in the worker process (JOBS_MODE=worker), never in the HTTP process.
 */
@Injectable()
export class VideoTranscoder implements OnModuleInit {
  private readonly log = new Logger(VideoTranscoder.name);

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly storage: StorageProvider,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit() {
    this.jobs.handle(QUEUES.videoTranscode, async (data) => {
      await this.transcode(String(data['videoId']));
    });
  }

  async transcode(videoId: string): Promise<void> {
    const [video] = await this.db.select().from(courseVideos).where(eq(courseVideos.id, videoId));
    if (!video?.sourcePath) throw new Error(`video ${videoId} has no source`);
    await this.db.update(courseVideos).set({ status: 'processing' }).where(eq(courseVideos.id, videoId));
    const work = await mkdtemp(join(tmpdir(), 'tebyad-hls-'));
    try {
      const input = await this.storage.localPath(video.sourcePath);
      const probe = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', input]);
      const duration = Math.round(Number.parseFloat(probe.trim()));
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('could not read video duration');

      const key = randomBytes(16);
      await writeFile(join(work, 'key.bin'), key);
      // key_info: URI written into the playlist, local key path, IV
      await writeFile(join(work, 'key.info'), `${KEY_URI}\n${join(work, 'key.bin')}\n${randomBytes(16).toString('hex')}\n`);

      const audio = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', input]);
      const hasAudio = audio.trim().length > 0;
      const heights = this.env.VIDEO_RENDITIONS.split(',').map(Number);
      const out = join(work, 'out');
      await mkdir(out);
      const args = ['-y', '-v', 'error', '-i', input];
      for (const _h of heights) {
        args.push('-map', '0:v:0');
        if (hasAudio) args.push('-map', '0:a:0');
      }
      heights.forEach((h, i) => {
        args.push(`-filter:v:${i}`, `scale=-2:'min(${h},ih)'`, `-b:v:${i}`, `${Math.round(h * 3.5)}k`, `-maxrate:v:${i}`, `${Math.round(h * 4)}k`, `-bufsize:v:${i}`, `${h * 7}k`);
      });
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-g', '48', '-keyint_min', '48', '-sc_threshold', '0');
      if (hasAudio) args.push('-c:a', 'aac', '-b:a', '96k', '-ac', '2');
      args.push(
        '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod',
        '-hls_key_info_file', join(work, 'key.info'),
        '-hls_segment_filename', join(out, 'v%v_%04d.ts'),
        '-master_pl_name', 'master.m3u8',
        '-var_stream_map', heights.map((_h, i) => (hasAudio ? `v:${i},a:${i}` : `v:${i}`)).join(' '),
        join(out, 'v%v.m3u8'),
      );
      await run('ffmpeg', args);

      await this.storage.removePrefix(videoKeys.hlsPrefix(videoId));
      await this.storage.putDir(videoKeys.hlsPrefix(videoId), out);
      await this.storage.put(videoKeys.aesKey(videoId), key);
      await this.db
        .update(courseVideos)
        .set({ status: 'ready', durationSeconds: duration, hlsPath: videoKeys.hlsFile(videoId, 'master.m3u8') })
        .where(eq(courseVideos.id, videoId));
      this.log.log(`video ${videoId} ready (${duration}s, ${heights.join('/')}p)`);
    } catch (e) {
      this.log.error(`transcode ${videoId} failed: ${(e as Error).message}`);
      await this.db.update(courseVideos).set({ status: 'failed' }).where(eq(courseVideos.id, videoId));
      throw e;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
}
