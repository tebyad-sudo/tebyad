import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { normalizePersian } from '@tebyad/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/database.module.js';
import { ArticleIndexer } from '../src/modules/clinical/article-indexer.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/**
 * Fake bge-m3: hashed bag of words with a tiny synonym table, so a query can match
 * an article semantically without sharing any keyword. Fake LLM: echoes a cited answer.
 */
const SYNONYMS: Record<string, string> = { پرفشاری: 'هایپرتانسیون', هایپرتانسیون: 'هایپرتانسیون' };
function fakeEmbed(text: string): number[] {
  const v: number[] = Array.from({ length: 1024 }, () => 0);
  for (const raw of normalizePersian(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    const w = SYNONYMS[raw] ?? raw;
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
    v[h % 1024]! += 1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

const llmRequests: { messages: { role: string; content: string }[] }[] = [];
let llmDown = false;

function startFakeAi(): Promise<Server> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = JSON.parse(body || '{}');
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/embeddings') {
        const input: string[] = Array.isArray(json.input) ? json.input : [json.input];
        res.end(JSON.stringify({ data: input.map((t, index) => ({ index, embedding: fakeEmbed(t) })) }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        llmRequests.push(json);
        if (llmDown) {
          res.statusCode = 500;
          res.end('{}');
          return;
        }
        const q: string = json.messages.at(-1).content;
        const content = q.includes('بی‌منبع') ? 'پاسخ در منابع نیست' : 'درمان اولیه شامل اصلاح سبک زندگی است [۱]. منبع ساختگی [9].';
        res.end(JSON.stringify({ model: 'fake-llm', choices: [{ message: { content } }], usage: { prompt_tokens: 120, completion_tokens: 30 } }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

describe('hybrid search and AI assistant (e2e)', () => {
  let app: INestApplication;
  let ai: Server;
  let db: Db;
  let articleId: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ai = await startFakeAi();
    const url = `http://127.0.0.1:${(ai.address() as AddressInfo).port}`;
    process.env.EMBEDDING_URL = url;
    process.env.LLM_BASE_URL = url;
    process.env.ASSISTANT_DAILY_LIMIT = '3';
    app = await createTestApp();
    db = app.get<Db>(DB);

    const admin = await loginAsAdmin(app, ['content_admin']);
    const cat = await http().post('/api/admin/clinical/categories').set(bearer(admin.token)).send({ title: 'قلب', slug: `heart-${Date.now()}` }).expect(201);
    const a = await http()
      .post('/api/admin/clinical/articles')
      .set(bearer(admin.token))
      .send({
        categoryId: cat.body.id,
        title: 'هایپرتانسیون در بزرگسالان',
        sections: [
          { heading: 'تعریف', html: '<p>هایپرتانسیون یعنی افزایش مداوم فشار شریانی.</p>' },
          { heading: 'درمان', html: '<p>اصلاح سبک زندگی و کاهش نمک اولین قدم درمان است.</p>' },
        ],
      })
      .expect(201);
    articleId = a.body.id;
    await http().post(`/api/admin/clinical/articles/${articleId}/status`).set(bearer(admin.token)).send({ status: 'published' }).expect(200);
    await app.get(ArticleIndexer).reindex(articleId);
  });

  afterAll(async () => {
    await app.close();
    ai.close();
  });

  it('indexes chunks with 1024-dim vectors', async () => {
    const rows = (await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM article_chunks WHERE article_id = ${articleId} AND embedding IS NOT NULL`)).rows;
    expect(rows[0]!.n).toBeGreaterThan(0);
  });

  it('search finds an article by meaning (no shared keyword) and marks how it matched', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const res = await http().get('/api/clinical/search').query({ q: 'پرفشاری' }).set(bearer(user)).expect(200);
    expect(res.body.semantic).toBe(true);
    const hit = res.body.items.find((i: { id: string }) => i.id === articleId);
    expect(hit).toMatchObject({ matchedBy: 'semantic' });
    const kw = await http().get('/api/clinical/search').query({ q: 'هایپرتانسیون' }).set(bearer(user)).expect(200);
    expect(kw.body.items[0]).toMatchObject({ id: articleId, matchedBy: 'both' });
  });

  it('assistant: needs a completed profile, redacts personal data, keeps only real citations, enforces daily quota', async () => {
    const res = await login(app, fakeMobile());
    const token = res.body.token as string;
    const denied = await http().post('/api/assistant/ask').set(bearer(token)).send({ question: 'درمان هایپرتانسیون چیست؟' }).expect(403);
    expect(denied.body.code).toBe('PROFILE_REQUIRED');

    await http().patch('/api/me').set(bearer(token)).send({ firstName: 'سارا', lastName: 'نمونه', academicLevel: 'انترن', university: 'دانشگاه نمونه' }).expect(200);
    const status = await http().get('/api/assistant/status').set(bearer(token)).expect(200);
    expect(status.body).toMatchObject({ enabled: true, profileCompleted: true, subscriptionActive: true, dailyLimit: 3, usedToday: 0 });

    const ok = await http()
      .post('/api/assistant/ask')
      .set(bearer(token))
      .send({ question: 'من سارا هستم با شماره 09123456789، درمان هایپرتانسیون چیست؟' })
      .expect(200);
    expect(ok.body.grounded).toBe(true);
    expect(ok.body.sources).toEqual([expect.objectContaining({ n: 1, articleId })]);
    expect(ok.body.disclaimer).toContain('جایگزین تشخیص');
    const sent = llmRequests.at(-1)!.messages.at(-1)!.content;
    expect(sent).not.toContain('09123456789');
    expect(sent).not.toContain('سارا');
    expect(sent).toContain('منابع:');
    const stored = (await db.execute<{ question_redacted: string; prompt_tokens: number; status: string }>(sql`SELECT question_redacted, prompt_tokens, status FROM assistant_queries WHERE id = ${ok.body.id}`)).rows[0]!;
    expect(stored).toMatchObject({ status: 'answered', prompt_tokens: 120 });
    expect(stored.question_redacted).not.toContain('0912');

    const ungrounded = await http().post('/api/assistant/ask').set(bearer(token)).send({ question: 'هایپرتانسیون بی‌منبع چیست؟' }).expect(200);
    expect(ungrounded.body).toMatchObject({ grounded: false, sources: [] });

    await http().post(`/api/assistant/queries/${ok.body.id}/feedback`).set(bearer(token)).send({ helpful: false, comment: 'ناقص' }).expect(200);

    // Provider outage: 502, not counted against the quota.
    llmDown = true;
    await http().post('/api/assistant/ask').set(bearer(token)).send({ question: 'درمان هایپرتانسیون؟' }).expect(502);
    llmDown = false;

    await http().post('/api/assistant/ask').set(bearer(token)).send({ question: 'تعریف هایپرتانسیون چیست؟' }).expect(200);
    const limited = await http().post('/api/assistant/ask').set(bearer(token)).send({ question: 'تعریف هایپرتانسیون چیست؟' }).expect(429);
    expect(limited.body.code).toBe('ASSISTANT_DAILY_LIMIT');

    const admin = await loginAsAdmin(app, ['content_admin']);
    const review = await http().get('/api/admin/assistant/review').query({ filter: 'unhelpful' }).set(bearer(admin.token)).expect(200);
    expect(review.body.some((r: { id: string }) => r.id === ok.body.id)).toBe(true);
  });

  it('without a subscription everyone still gets one question a day (owner 12-25)', async () => {
    const res = await login(app, fakeMobile());
    const token = res.body.token as string;
    await db.execute(sql`UPDATE subscription_periods SET revoked_at = now() WHERE user_id = ${res.body.user.id}`);
    await http().patch('/api/me').set(bearer(token)).send({ firstName: 'رضا', lastName: 'نمونه', academicLevel: 'انترن', university: 'دانشگاه نمونه' }).expect(200);
    const status = await http().get('/api/assistant/status').set(bearer(token)).expect(200);
    expect(status.body).toMatchObject({ subscriptionActive: false, dailyLimit: 1, usedToday: 0 });
    await http().post('/api/assistant/ask').set(bearer(token)).send({ question: 'درمان هایپرتانسیون چیست؟' }).expect(200);
    const over = await http().post('/api/assistant/ask').set(bearer(token)).send({ question: 'تعریف هایپرتانسیون چیست؟' }).expect(402);
    expect(over.body.code).toBe('ASSISTANT_FREE_LIMIT');
    expect(over.body.message).toContain('۳ پرسش'); // the subscriber limit in force, not a fixed number
  });

  // Own client IP: the per-IP request limit of this route must not answer instead of the quota.
  it('parallel questions cannot pass the daily limit', async () => {
    const res = await login(app, fakeMobile());
    const token = res.body.token as string;
    await http().patch('/api/me').set(bearer(token)).send({ firstName: 'مینا', lastName: 'نمونه', academicLevel: 'انترن', university: 'دانشگاه نمونه' }).expect(200);
    const all = await Promise.all(Array.from({ length: 8 }, () => http().post('/api/assistant/ask').set('X-Forwarded-For', '203.0.113.8').set(bearer(token)).send({ question: 'تعریف هایپرتانسیون چیست؟' })));
    expect(all.filter((r) => r.status === 200)).toHaveLength(3);
    expect(all.filter((r) => r.body.code === 'ASSISTANT_DAILY_LIMIT')).toHaveLength(5);
  });
});
