import { createHash } from 'node:crypto';

/**
 * Signature of an HLS playback link (DEC-043, TASK-017).
 *
 * It is exactly what Nginx `secure_link_md5 "$exp$video$user $secret"` computes
 * (MD5, base64url without padding, 22 chars), so Nginx can check the link and
 * serve playlists and segments straight from disk without calling the API.
 * The secret is at the end, after a space, which is the form Nginx documents
 * and avoids length-extension tricks on the prefix. Keep this and
 * infra/nginx/templates/default.conf.template in sync.
 */
export function hlsLinkSignature(secret: string, videoId: string, userId: string, exp: number): string {
  return createHash('md5').update(`${exp}${videoId}${userId} ${secret}`).digest('base64url');
}
