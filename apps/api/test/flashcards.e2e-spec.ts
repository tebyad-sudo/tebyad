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

  it('rejects non-apkg files and the new zstd format', async () => {
    await http().post('/api/admin/flashcards/import').set(bearer(admin)).attach('file', Buffer.from('hello'), 'x.apkg').expect(400);
    const { zipSync } = await import('fflate');
    const modern = Buffer.from(zipSync({ 'collection.anki21b': new Uint8Array([1, 2, 3]) }));
    const res = await http().post('/api/admin/flashcards/import').set(bearer(admin)).attach('file', modern, 'new.apkg').expect(422);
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
    // replay: grade 4 then 5 → repetitions 2, interval 6 days after the 5
    expect(a.body.states[0]).toMatchObject({ cardId, repetitions: 2, intervalDays: 6 });
    expect(new Date(a.body.states[0].dueAt).getTime()).toBe(t0 + 7 * 86_400_000);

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
