import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { buildApkg, TINY_PNG } from './anki-fixture.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

describe('flashcards (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  let deckId: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    admin = (await loginAsAdmin(app, ['content_admin'])).token;
  });
  afterAll(async () => app.close());

  const notes = [
    { guid: 'g-1', fields: ['قلب چند حفره دارد؟ <img src="heart.png">', 'چهار'] },
    { guid: 'g-2', fields: ['سؤال نمونه دوم<script>alert(1)</script>', 'پاسخ دوم'] },
    { guid: 'g-3', fields: ['داروی {{c1::نمونه}} برای {{c2::بیماری فرضی::بیماری}}'], cloze: true },
  ];

  it('imports a synthetic .apkg (unpublished, sanitized, media stored)', async () => {
    const apkg = await buildApkg({ deckName: 'دسته آزمایشی::زیر', notes, media: { 'heart.png': TINY_PNG, 'evil.svg': new Uint8Array([60]) } });
    const res = await http().post('/api/admin/flashcards/import').set(bearer(admin)).attach('file', apkg, 'sample.apkg').expect(201);
    expect(res.body).toMatchObject({ cards: 3, removed: 0, media: 1 });
    expect(res.body.deck.title).toBe('دسته آزمایشی');
    expect(res.body.deck.isPublished).toBe(false);
    expect(res.body.warnings.length).toBe(1); // svg skipped
    deckId = res.body.deck.id;
  });

  it('rejects non-apkg files and a damaged package in the new format', async () => {
    await http().post('/api/admin/flashcards/import').set(bearer(admin)).attach('file', Buffer.from('hello'), 'x.apkg').expect(400);
    const { zipSync } = await import('fflate');
    const damaged = Buffer.from(zipSync({ 'collection.anki21b': new Uint8Array([1, 2, 3]) }));
    const res = await http().post('/api/admin/flashcards/import').set(bearer(admin)).attach('file', damaged, 'new.apkg').expect(422);
    expect(res.body.code).toBe('ANKI_FORMAT');
  });

  it('hidden until published; study shows new cards with clean HTML and media URLs', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    let decks = await http().get('/api/flashcards/decks').set(bearer(user)).expect(200);
    expect(decks.body.find((d: { id: string }) => d.id === deckId)).toBeUndefined();

    await http().put(`/api/admin/flashcards/decks/${deckId}`).set(bearer(admin)).send({ title: 'دسته آزمایشی', isPublished: true }).expect(200);
    decks = await http().get('/api/flashcards/decks').set(bearer(user)).expect(200);
    expect(decks.body.find((d: { id: string }) => d.id === deckId)).toMatchObject({ cardCount: 3, newCount: 3, dueCount: 0 });

    const study = await http().get(`/api/flashcards/decks/${deckId}/study`).set(bearer(user)).expect(200);
    expect(study.body.cards).toHaveLength(3);
    const [c1, c2, c3] = study.body.cards;
    expect(c2.frontHtml).not.toContain('script');
    expect(c3.frontHtml).toContain('[بیماری]');
    expect(c3.backHtml).toContain('<mark>نمونه</mark>');
    const src = /src="([^"]+)"/.exec(c1.frontHtml)![1]!;
    expect(src).toMatch(new RegExp(`^/api/flashcards/media/${deckId}/[a-f0-9]{32}\\.png$`));
    const img = await http().get(src).set(bearer(user)).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    await http().get(src).expect(401);
    await http().get(`/api/flashcards/media/${deckId}/..%2F..%2Fetc.png`).set(bearer(user)).expect(400);
  });

  it('offline sync: idempotent, out-of-order logs are replayed in time order', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const { cards } = (await http().get(`/api/flashcards/decks/${deckId}/cards`).set(bearer(user)).expect(200)).body;
    const cardId = cards[0].id as string;
    const t0 = Date.now() - 10 * 86_400_000;
    const r = (id: string, grade: number, days: number) => ({ clientReviewId: `review-${id}`, cardId, grade, reviewedAt: new Date(t0 + days * 86_400_000).toISOString() });

    // device B uploads the later review first
    const b = await http().post('/api/flashcards/reviews').set(bearer(user)).send({ reviews: [r('b2', 5, 1)] }).expect(200);
    expect(b.body.states[0].repetitions).toBe(1);
    // device A uploads the earlier one (and a duplicate of B's)
    const a = await http().post('/api/flashcards/reviews').set(bearer(user)).send({ reviews: [r('a1', 4, 0), r('b2', 5, 1)] }).expect(200);
    expect(a.body).toMatchObject({ accepted: 1, duplicates: 1, rejected: 0 });
    // replay: «خوب» on a new card → 10-minute step; «آسان» a day later graduates (1 day)
    expect(a.body.states[0]).toMatchObject({ cardId, repetitions: 1, intervalDays: 1, learningStep: 3, mastered: false });
    expect(new Date(a.body.states[0].dueAt).getTime()).toBe(t0 + 2 * 86_400_000);

    // unknown card is rejected, not stored
    const bad = await http()
      .post('/api/flashcards/reviews')
      .set(bearer(user))
      .send({ reviews: [{ ...r('x', 3, 2), cardId: '00000000-0000-4000-8000-000000000000' }] })
      .expect(200);
    expect(bad.body).toMatchObject({ accepted: 0, rejected: 1 });

    const since = await http().get('/api/flashcards/states').query({ since: new Date(Date.now() - 60_000).toISOString() }).set(bearer(user)).expect(200);
    expect(since.body.states.map((s: { cardId: string }) => s.cardId)).toEqual([cardId]);

    // card is due (due date in the past) and comes first in study
    const study = await http().get(`/api/flashcards/decks/${deckId}/study`).set(bearer(user)).expect(200);
    expect(study.body.cards[0]).toMatchObject({ id: cardId, isNew: false });
    expect(study.body.cards.filter((c: { isNew: boolean }) => c.isNew)).toHaveLength(2);
  });

  it('learning steps: «دوباره» brings a new card back in one minute', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const { cards } = (await http().get(`/api/flashcards/decks/${deckId}/cards`).set(bearer(user)).expect(200)).body;
    const at = new Date();
    const res = await http()
      .post('/api/flashcards/reviews')
      .set(bearer(user))
      .send({ reviews: [{ clientReviewId: 'again-0001', cardId: cards[1].id, grade: 1, reviewedAt: at.toISOString() }] })
      .expect(200);
    expect(res.body.states[0]).toMatchObject({ learningStep: 1, repetitions: 0 });
    expect(new Date(res.body.states[0].dueAt).getTime() - at.getTime()).toBe(60_000);
  });

  it('study desk: add decks, interleaved session over usable desk decks, progress counts', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const apkg = await buildApkg({ deckName: 'دسته دوم', notes: [1, 2, 3, 4].map((i) => ({ guid: `d2-${i}`, fields: [`س ${i}`, `ج ${i}`] })) });
    const second = (await http().post('/api/admin/flashcards/import').set(bearer(admin)).attach('file', apkg, 'two.apkg').expect(201)).body.deck.id as string;
    await http().put(`/api/admin/flashcards/decks/${second}`).set(bearer(admin)).send({ title: 'دسته دوم', isPublished: true, source: 'منبع نمونه' }).expect(200);

    expect((await http().get('/api/flashcards/desk').set(bearer(user)).expect(200)).body).toEqual([]);
    expect((await http().get('/api/flashcards/desk/study').set(bearer(user)).expect(200)).body).toEqual({ cards: [], deckCount: 0 });

    await http().put(`/api/flashcards/desk/${deckId}`).set(bearer(user)).expect(200);
    await http().put(`/api/flashcards/desk/${deckId}`).set(bearer(user)).expect(200); // idempotent
    await http().put(`/api/flashcards/desk/${second}`).set(bearer(user)).expect(200);
    await http().put('/api/flashcards/desk/00000000-0000-4000-8000-000000000000').set(bearer(user)).expect(404);

    const s = (await http().get('/api/flashcards/desk/study').query({ newLimit: 4 }).set(bearer(user)).expect(200)).body;
    expect(s.deckCount).toBe(2);
    expect(s.cards).toHaveLength(4);
    // round-robin: new cards come from both decks, not just the first
    expect(new Set(s.cards.map((c: { deckId: string }) => c.deckId))).toEqual(new Set([deckId, second]));

    await http()
      .post('/api/flashcards/reviews')
      .set(bearer(user))
      .send({ reviews: [{ clientReviewId: 'desk-0001', cardId: s.cards[0].id, grade: 5, reviewedAt: new Date().toISOString() }] })
      .expect(200);
    const desk = (await http().get('/api/flashcards/desk').set(bearer(user)).expect(200)).body as { id: string; studiedCount: number; masteredCount: number; source: string | null; chapterCount: number }[];
    expect(desk).toHaveLength(2);
    expect(desk.reduce((n, d) => n + d.studiedCount, 0)).toBe(1);
    expect(desk.find((d) => d.id === second)!.source).toBe('منبع نمونه');

    await http().delete(`/api/flashcards/desk/${second}`).set(bearer(user)).expect(200);
    expect((await http().get('/api/flashcards/desk').set(bearer(user)).expect(200)).body).toHaveLength(1);
  });

  it('re-import updates by GUID and removes missing cards', async () => {
    const apkg = await buildApkg({ deckName: 'x', notes: [{ guid: 'g-1', fields: ['متن جدید', 'چهار'] }, { guid: 'g-4', fields: ['کارت تازه', 'پاسخ'] }] });
    const res = await http()
      .post('/api/admin/flashcards/import')
      .set(bearer(admin))
      .field('deckId', deckId)
      .attach('file', apkg, 'sample.apkg')
      .expect(201);
    expect(res.body).toMatchObject({ cards: 2, removed: 2 });
    expect(res.body.deck.title).toBe('دسته آزمایشی');
  });
});
