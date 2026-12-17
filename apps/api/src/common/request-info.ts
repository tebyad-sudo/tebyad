import type { Request } from 'express';

/** Client IP (Nginx sets X-Forwarded-For; `trust proxy` is enabled in main.ts). */
export function clientIp(req: Request): string | null {
  const ip = req.ip ?? req.socket.remoteAddress ?? null;
  if (!ip) return null;
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

/**
 * Short Persian label for the "which session should be closed?" screen (DEC-012).
 * Only a hint for the user, never used for security decisions.
 */
export function deviceLabel(userAgent: string | undefined): string {
  if (!userAgent) return 'دستگاه نامشخص';
  const ua = userAgent.toLowerCase();
  const os = ua.includes('android')
    ? 'اندروید'
    : ua.includes('iphone') || ua.includes('ipad')
      ? 'آیفون/آیپد'
      : ua.includes('windows')
        ? 'ویندوز'
        : ua.includes('mac os')
          ? 'مک'
          : ua.includes('linux')
            ? 'لینوکس'
            : 'دستگاه نامشخص';
  const browser = ua.includes('edg/')
    ? 'Edge'
    : ua.includes('firefox')
      ? 'Firefox'
      : ua.includes('chrome')
        ? 'Chrome'
        : ua.includes('safari')
          ? 'Safari'
          : '';
  return browser ? `${os} - ${browser}` : os;
}
