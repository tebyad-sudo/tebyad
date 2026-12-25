import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Controller, Get, type INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { Public } from '../src/modules/auth/auth.guard.js';

const received: { headers: Record<string, unknown>; body: string }[] = [];

@Controller('boom')
class BoomController {
  @Public()
  @Get(':id')
  boom() {
    throw new Error('database exploded for 09121112233');
  }
}
@Module({ imports: [AppModule], controllers: [BoomController] })
class TestModule {}

describe('monitoring (e2e)', () => {
  let app: INestApplication;
  let tracker: Server;

  beforeAll(async () => {
    tracker = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.end('{}');
      });
    });
    await new Promise<void>((r) => tracker.listen(0, '127.0.0.1', () => r()));
    process.env.ERROR_TRACKER_DSN = `http://publickey@127.0.0.1:${(tracker.address() as AddressInfo).port}/5`;
    process.env.APP_RELEASE = 'test-release';
    const ref = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = ref.createNestApplication();
    configureApp(app);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    tracker.close();
  });

  const waitFor = async (n: number) => {
    for (let i = 0; i < 50 && received.length < n; i++) await new Promise((r) => setTimeout(r, 20));
  };

  it('reports 5xx with the route pattern and no personal data; 4xx are not reported', async () => {
    const res = await request(app.getHttpServer()).get('/api/boom/123?mobile=09121112233').expect(500);
    expect(res.body.message).toBe('Internal server error');
    await waitFor(1);
    expect(received).toHaveLength(1);
    expect(received[0]!.headers['x-sentry-auth']).toContain('sentry_key=publickey');
    const event = JSON.parse(received[0]!.body.split('\n')[2]!);
    expect(event).toMatchObject({ release: 'test-release', transaction: 'GET /api/boom/:id', tags: { source: 'api' } });
    expect(received[0]!.body).not.toContain('09121112233');
    expect(received[0]!.body).not.toContain('123?');

    await request(app.getHttpServer()).get('/api/me').expect(401);
    await new Promise((r) => setTimeout(r, 100));
    expect(received).toHaveLength(1);
  });

  it('forwards browser errors (validated, path only)', async () => {
    await request(app.getHttpServer()).post('/api/telemetry/client-error').send({ message: 'x is undefined', path: '/exams', stack: 'at a (b.js:1:2)' }).expect(204);
    await request(app.getHttpServer()).post('/api/telemetry/client-error').send({ message: 'x', path: '/exams?mobile=0912' }).expect(400);
    await waitFor(2);
    const event = JSON.parse(received[1]!.body.split('\n')[2]!);
    expect(event).toMatchObject({ platform: 'javascript', tags: { source: 'web' }, transaction: '/exams' });
  });

  it('health and readiness', async () => {
    const live = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(live.body).toMatchObject({ status: 'ok', release: 'test-release' });
    const ready = await request(app.getHttpServer()).get('/api/health/ready').expect(200);
    expect(ready.body).toMatchObject({ status: 'ok', queues: null });
    expect(ready.body.pool.total).toBeGreaterThan(0);
  });
});
