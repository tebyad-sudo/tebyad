import { fileOf } from '../catalog/product-files.js';

/** URLs of an explanation's picture, audio and video; each one is access checked (question-media.ts). */
export type MediaCols = { id: string; explanationImageKey: string | null; explanationAudioKey: string | null; explanationVideoUrl: string | null };

export function explanationMediaUrls(q: MediaCols) {
  const url = (k: string) => `/api/media/questions/${q.id}/${fileOf(k)}`;
  return {
    imageUrl: q.explanationImageKey ? url(q.explanationImageKey) : null,
    audioUrl: q.explanationAudioKey ? url(q.explanationAudioKey) : null,
    videoUrl: q.explanationVideoUrl ? `/api/media/questions/${q.id}/video` : null,
  };
}
