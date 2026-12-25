import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { InjectDb, type Db } from '../../db/database.module.js';
import { podcastEpisodes, podcasts } from '../../db/schema/index.js';
import { fileOf, productFileUrl, productLinkUrl } from './product-files.js';

type Episode = typeof podcastEpisodes.$inferSelect;

/** Where the player fetches an episode; null when the caller may not play it or it has no audio yet. */
export function episodeAudio(podcastId: string, e: Episode, canUse: boolean) {
  if (!canUse && !e.isFreePreview) return null;
  if (e.audioKey) return { kind: 'upload' as const, url: productFileUrl(podcastId, fileOf(e.audioKey)) };
  if (e.audioUrl) return { kind: 'link' as const, url: productLinkUrl(podcastId, e.id) };
  return null;
}

@Injectable()
export class PodcastsService {
  constructor(@InjectDb() private readonly db: Db) {}

  /** Published episodes in order; audio links only for what the caller may play. */
  async detail(podcastId: string, canUse: boolean) {
    const [p] = await this.db.select({ host: podcasts.host }).from(podcasts).where(eq(podcasts.id, podcastId));
    const eps = await this.db
      .select()
      .from(podcastEpisodes)
      .where(and(eq(podcastEpisodes.podcastId, podcastId), isNull(podcastEpisodes.deletedAt)))
      .orderBy(asc(podcastEpisodes.sortOrder), asc(podcastEpisodes.createdAt));
    return {
      host: p?.host ?? null,
      episodes: eps
        .filter((e) => e.publishedAt === null || e.publishedAt <= new Date())
        .map((e) => ({
          id: e.id,
          title: e.title,
          descriptionHtml: e.descriptionHtml,
          durationSeconds: e.durationSeconds,
          isFreePreview: e.isFreePreview,
          audio: episodeAudio(podcastId, e, canUse),
        })),
    };
  }

  /** The episode that owns a stored audio file or link, if any (for free-preview checks). */
  async episodeByKey(podcastId: string, key: string) {
    const [e] = await this.db
      .select()
      .from(podcastEpisodes)
      .where(and(eq(podcastEpisodes.podcastId, podcastId), eq(podcastEpisodes.audioKey, key), isNull(podcastEpisodes.deletedAt)));
    return e ?? null;
  }

  async episode(podcastId: string, episodeId: string) {
    const [e] = await this.db
      .select()
      .from(podcastEpisodes)
      .where(and(eq(podcastEpisodes.podcastId, podcastId), eq(podcastEpisodes.id, episodeId), isNull(podcastEpisodes.deletedAt)));
    return e ?? null;
  }
}
