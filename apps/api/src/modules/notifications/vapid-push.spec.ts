import { describe, expect, it, vi } from 'vitest';

const calls: unknown[][] = [];
vi.mock('web-push', () => {
  class WebPushError extends Error {
    constructor(public statusCode: number) {
      super(`push ${statusCode}`);
    }
  }
  return {
    WebPushError,
    sendNotification: vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      const endpoint = (args[0] as { endpoint: string }).endpoint;
      if (endpoint.endsWith('/gone')) throw new WebPushError(410);
      if (endpoint.endsWith('/down')) throw new WebPushError(503);
      return { statusCode: 201, body: '', headers: {} };
    }),
  };
});

const { VapidPushSender } = await import('./notifications.service.js');

describe('VapidPushSender', () => {
  const vapid = { subject: 'mailto:test@example.com', publicKey: 'pub', privateKey: 'priv' };
  const keys = { p256dh: 'p', auth: 'a' };
  const msg = { title: 'عنوان', text: 'متن', url: '/account' };

  it('sends JSON payload with VAPID details and a TTL', async () => {
    const s = new VapidPushSender(vapid);
    expect(await s.send({ endpoint: 'https://push.example/ok', keys }, msg)).toBe('ok');
    const [sub, payload, opts] = calls.at(-1)!;
    expect(sub).toEqual({ endpoint: 'https://push.example/ok', keys });
    expect(JSON.parse(payload as string)).toEqual({ title: 'عنوان', body: 'متن', url: '/account' });
    expect(opts).toMatchObject({ vapidDetails: vapid, TTL: 86400 });
  });

  it('maps 404/410 to "gone" and rethrows other errors for retry', async () => {
    const s = new VapidPushSender(vapid);
    expect(await s.send({ endpoint: 'https://push.example/gone', keys }, msg)).toBe('gone');
    await expect(s.send({ endpoint: 'https://push.example/down', keys }, msg)).rejects.toThrow('push 503');
  });
});
