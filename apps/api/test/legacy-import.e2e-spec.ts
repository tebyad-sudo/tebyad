/**
 * Legacy import end to end, on FAKE spreadsheets generated here in the same
 * shape as the previous system's export (one .xlsx per collection, first row =
 * field names). Nothing real: mobiles are in the 0999 range, names are «نمونه».
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import writeExcelFile from 'write-excel-file/node';
import { DB, type Db } from '../src/db/database.module.js';
import { LegacyImporter } from '../src/legacy/importer.js';
import { legacyStorageKey } from '../src/legacy/mapping.js';
import { StorageProvider } from '../src/modules/storage/storage.js';
import { TINY_PNG } from './anki-fixture.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

type Cell = string | number | boolean | null;

let seq = 0;
/** A fake ObjectId: creation time (seconds) + a counter. */
function oid(at = new Date('2023-03-01T10:00:00Z')): string {
  seq++;
  return Math.floor(at.getTime() / 1000).toString(16).padStart(8, '0') + (0xabc000 + seq).toString(16).padStart(16, '0');
}

async function sheet(dir: string, name: string, rows: Record<string, Cell>[]) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const data = [keys.map((k) => ({ value: k })), ...rows.map((r) => keys.map((k) => ({ value: r[k] ?? null })))];
  await writeExcelFile(data as never).toFile(join(dir, `${name}.xlsx`));
}

describe('legacy import (e2e, fake data)', () => {
  let app: INestApplication;
  let db: Db;
  let dir: string;
  const http = () => request(app.getHttpServer());

  // Fake people. The export stores mobiles as numbers without the leading 0.
  const buyer = fakeMobile();
  const lapsed = fakeMobile();
  const already = fakeMobile();
  const asNumber = (m: string) => Number(m.slice(1));
  const future = new Date(Date.now() + 40 * 86400_000).toISOString();
  const past = new Date(Date.now() - 40 * 86400_000).toISOString();

  const ids = {
    deckA: oid(),
    deckB: oid(),
    deckC: oid(),
    shelf: oid(),
    pack: oid(),
    channel: oid(),
    episodeDemo: oid(),
    episodePaid: oid(),
    order: oid(),
    drug: oid(),
    plan: oid(),
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
    dir = mkdtempSync(join(tmpdir(), 'tebyad-legacy-'));

    // An account that already exists before the import (logged in on the new app first).
    await login(app, already);

    await sheet(dir, 'memberships', [{ _id: `"${ids.plan}"`, Name: 'اشتراک نمونه ⭐️', Day: 30, Price: 100000, Discount: 80000 }]);
    await sheet(dir, 'customers', [
      { _id: oid(), Name: 'کاربر نمونه', Mobile: asNumber(buyer), Major: 'پزشکی', University: 'دانشگاه نمونه', StartDate: past, EndDate: future, PushToken: 'secret-token' },
      { _id: oid(), Name: 'نمونه دوم', Mobile: asNumber(lapsed), StartDate: past, EndDate: past },
      { _id: oid(), Name: 'نمونه سوم', Mobile: asNumber(already), StartDate: past, EndDate: future },
      { _id: oid(), Name: 'شماره خراب', Mobile: 12345 },
    ]);
    await sheet(dir, 'courses', [
      { _id: ids.deckA, Name: 'بسته نمونه الف', Pic: '/uploads/deck-a.png', date: '2023-01-01' },
      { _id: ids.deckB, Name: 'بسته نمونه ب', date: '2023-01-02' },
      { _id: ids.deckC, Name: 'بسته نمونه ج', date: '2023-01-03' },
    ]);
    await sheet(dir, 'contents', [
      { _id: oid(), Course: ids.deckA, Question: 'سؤال نمونه ۱\nخط دوم', Answer: 'پاسخ <b>نمونه</b>', PicAnswer: '/uploads/card 1.png', Chapter: 'فصل یک' },
      { _id: oid(), Course: ids.deckA, Question: 'سؤال نمونه ۲', Answer: 'پاسخ ۲', Chapter: 'فصل دو' },
      { _id: oid(), Course: ids.deckB, Question: 'سؤال ب', Answer: 'پاسخ ب' },
      { _id: oid(), Course: oid(), Question: 'کارت بی‌صاحب', Answer: '-' },
    ]);
    await sheet(dir, 'categories', [{ _id: ids.shelf, CategoryName: 'قفسه نمونه', Course: JSON.stringify([ids.deckA, ids.deckB]) }]);
    await sheet(dir, 'fullcourses', [{ _id: ids.pack, Name: 'پکیج نمونه', Course: JSON.stringify([ids.deckB, ids.deckC]) }]);
    await sheet(dir, 'stores', [
      { _id: oid(), Mobile: asNumber(buyer), Course: JSON.stringify([{ _id: ids.deckA, Name: 'بسته نمونه الف' }]), Date: past },
      { _id: oid(), Mobile: asNumber(buyer), Course: JSON.stringify([ids.pack]), Date: past },
      { _id: oid(), Mobile: asNumber(already), Course: JSON.stringify([ids.deckC]), Date: past },
    ]);
    await sheet(dir, 'chvideocourses', [{ _id: ids.channel, Title: 'دوره ویدیویی نمونه', Price: 50000, Pic: 'https://www.tebyad.ir/uploads/vc.png' }]);
    await sheet(dir, 'epvideocourses', [
      { _id: ids.episodeDemo, ChannelId: ids.channel, Title: 'قسمت رایگان', Video: '/videocourse/demo.mp4', IsDemo: true, Time: '۱۲:۳۰' },
      { _id: ids.episodePaid, ChannelId: ids.channel, Title: 'قسمت پولی', Video: '/videocourse/paid.mp4', IsDemo: false, Time: '10:00' },
    ]);
    await sheet(dir, 'storevideocourses', [{ _id: oid(), Mobile: asNumber(buyer), VideoCourseId: JSON.stringify([ids.channel]), Date: past }]);
    await sheet(dir, 'transactionmemberships', [
      { _id: oid(), Mobile: asNumber(buyer), Amount: 80000, StatusNumber: 100, RId: 123456789, Date: past },
      { _id: oid(), Mobile: asNumber(buyer), Amount: 80000, StatusNumber: -21, Date: past },
    ]);
    await sheet(dir, 'orders', [
      { _id: ids.order, Category: 'EM', Title_Fa: 'اوردر نمونه', Title_En: 'Sample order', OrderBody: '<p>متن نمونه</p><img src="/uploads/order.png">', Keyword: 'کلیدواژه‌نمونه' },
      { _id: ids.drug, Category: 'DRUG', Title_Fa: 'داروی نمونه', OrderBody: '<p>قرص نمونه</p>', Disc: 'دوز نمونه' },
      { _id: oid(), Category: 'EM', Title_Fa: 'خالی', OrderBody: '-' },
    ]);
    await sheet(dir, 'orderfails', [{ _id: oid(), Query: 'جستجوی بی‌نتیجه نمونه', Mobile: asNumber(buyer) }]);
    await sheet(dir, 'discountcodes', [{ _id: oid(), Code: `FAKE${Date.now() % 100000}`, Percent: 20 }]);
    await sheet(dir, 'users', [{ _id: oid(), UserName: 'admin', Password: 'plain-text-secret' }]);
    writeFileSync(join(dir, 'README.txt'), 'fake');
  });
  afterAll(async () => app.close());

  it('imports the export, keeps secrets out, and is safe to run again', async () => {
    const first = await new LegacyImporter(db, { dir }).run();
    expect(first.content).toMatchObject({ plans: 1, flashcardDecks: 3, flashcardGroups: 1, flashcards: 3, videoCourses: 1, videos: 2, clinicalArticles: 2, clinicalSkippedEmpty: 1, discountCodes: 1, failedSearches: 1 });
    expect(first.people).toMatchObject({ customers: 4, customersInvalidMobile: 1, activeMemberships: 2, existingUsersMatched: 1 });
    expect(first.warnings.join(' ')).toContain('1 cards belong to decks that are not in the export');

    const leaked = await db.execute(sql`SELECT count(*)::int AS n FROM legacy_records WHERE data::text LIKE '%secret%'`);
    expect(leaked.rows[0]).toEqual({ n: 0 });

    const again = await new LegacyImporter(db, { dir }).run();
    expect(again.content.flashcards).toBe(3);
    const decks = await db.execute(sql`SELECT count(*)::int AS n FROM legacy_id_map WHERE collection = 'courses' AND legacy_id IN (${ids.deckA}, ${ids.deckB}, ${ids.deckC})`);
    expect(decks.rows[0]).toEqual({ n: 3 });
    const cards = await db.execute(sql`SELECT count(*)::int AS n FROM flashcards WHERE anki_guid LIKE 'legacy:%' AND deck_id IN (SELECT entity_id FROM legacy_id_map WHERE collection = 'courses' AND legacy_id = ${ids.deckA})`);
    expect(cards.rows[0]).toEqual({ n: 2 });
  });

  it('plan price comes from the old discounted price, in Rial', async () => {
    const res = await db.execute(sql`SELECT p.title, pp.price_rial::text AS price FROM subscription_plans p JOIN plan_prices pp ON pp.plan_id = p.id AND pp.valid_to IS NULL WHERE p.code = 'legacy-30d'`);
    expect(res.rows[0]).toEqual({ title: 'اشتراک نمونه', price: '800000' });
  });

  it('first login restores the remaining membership, owned decks, video course and profile', async () => {
    const res = await login(app, buyer);
    const token = res.body.token as string;
    const me = await http().get('/api/me').set(bearer(token)).expect(200);
    expect(me.body).toMatchObject({ firstName: 'کاربر', lastName: 'نمونه', university: 'دانشگاه نمونه' });
    const periods = await db.execute(sql`SELECT source::text FROM subscription_periods WHERE user_id = ${res.body.user.id} ORDER BY source`);
    expect(periods.rows.map((r) => r.source)).toContain('legacy_import');

    const decks = await http().get('/api/flashcards/decks').set(bearer(token)).expect(200);
    const mine = decks.body.filter((d: { owned: boolean }) => d.owned).map((d: { title: string }) => d.title).sort();
    expect(mine).toEqual(['بسته نمونه الف', 'بسته نمونه ب', 'بسته نمونه ج']); // deck + package (ب, ج)
    const a = decks.body.find((d: { title: string }) => d.title === 'بسته نمونه الف');
    expect(a.coverUrl).toBe('/api/media/legacy/uploads/deck-a.png');
    expect(a.groupIds).toHaveLength(1);

    const groups = await http().get('/api/flashcards/groups').set(bearer(token)).expect(200);
    expect(groups.body.find((g: { title: string }) => g.title === 'قفسه نمونه').deckIds).toHaveLength(2);

    const enrolled = await db.execute(sql`SELECT count(*)::int AS n FROM product_entitlements e JOIN products p ON p.id = e.product_id WHERE e.user_id = ${res.body.user.id} AND e.source = 'legacy_import' AND p.kind IN ('course', 'channel')`);
    expect(enrolled.rows[0]).toEqual({ n: 1 });
  });

  // Lapsed = ended more than the 3-hour grace ago (DEC-076); a period that ended seconds ago is still open for a user in the app.
  it('owned decks stay open after the subscription ends; others do not', async () => {
    const res = await login(app, buyer);
    const token = res.body.token as string;
    await db.execute(sql`UPDATE subscription_periods SET ends_at = now() - interval '4 hours', starts_at = now() - interval '2 days' WHERE user_id = ${res.body.user.id}`);
    const deckA = (await db.execute<{ id: string }>(sql`SELECT entity_id AS id FROM legacy_id_map WHERE collection = 'courses' AND legacy_id = ${ids.deckA}`)).rows[0]!.id;
    const study = await http().get(`/api/flashcards/decks/${deckA}/study`).set(bearer(token)).expect(200);
    expect(study.body.cards).toHaveLength(2);
    expect(study.body.cards[0].chapter).toBe('فصل یک');
    expect(study.body.cards[0].frontHtml).toMatch(/<br\s*\/?>/);
    expect(study.body.cards[0].backHtml).toContain('src="/api/media/legacy/uploads/card%201.png"');

    const stranger = (await login(app, fakeMobile())).body;
    await db.execute(sql`UPDATE subscription_periods SET ends_at = now() - interval '4 hours', starts_at = now() - interval '2 days' WHERE user_id = ${stranger.user.id}`);
    await http().get(`/api/flashcards/decks/${deckA}/study`).set(bearer(stranger.token)).expect(402);
  });

  it('a lapsed membership is history only; an account that existed before the import got its deck', async () => {
    const lapsedUser = (await login(app, lapsed)).body;
    const legacy = await db.execute(sql`SELECT count(*)::int AS n FROM subscription_periods WHERE user_id = ${lapsedUser.user.id} AND source = 'legacy_import'`);
    expect(legacy.rows[0]).toEqual({ n: 0 });
    const old = (await login(app, already)).body;
    const grants = await db.execute(sql`SELECT count(*)::int AS n FROM product_entitlements e JOIN products p ON p.id = e.product_id WHERE e.user_id = ${old.user.id} AND p.kind = 'flashcard_deck'`);
    expect(grants.rows[0]).toEqual({ n: 1 });
  });

  it('serves legacy media to logged-in users only, including hashed names', async () => {
    const storage = app.get(StorageProvider);
    await storage.put(legacyStorageKey('uploads/deck-a.png'), TINY_PNG);
    await storage.put(legacyStorageKey('uploads/card 1.png'), TINY_PNG);
    const token = (await login(app, fakeMobile())).body.token as string;
    await http().get('/api/media/legacy/uploads/deck-a.png').expect(401);
    const ok = await http().get('/api/media/legacy/uploads/deck-a.png').set(bearer(token)).expect(200);
    expect(ok.headers['content-type']).toBe('image/png');
    await http().get('/api/media/legacy/uploads/card%201.png').set(bearer(token)).expect(200);
    await http().get('/api/media/legacy/uploads/..%2F..%2Fetc%2Fpasswd.png').set(bearer(token)).expect(404);
    await http().get('/api/media/legacy/other/x.png').set(bearer(token)).expect(404);
  });

  it('video course: unpublished, waiting for files; the free episode needs no purchase once ready', async () => {
    const courseId = (await db.execute<{ id: string }>(sql`SELECT entity_id AS id FROM legacy_id_map WHERE collection = 'chvideocourses' AND legacy_id = ${ids.channel}`)).rows[0]!.id;
    const vids = await db.execute<{ id: string; status: string; is_free_preview: boolean; duration_seconds: number }>(
      sql`SELECT v.id, v.status::text, v.is_free_preview, v.duration_seconds FROM course_videos v JOIN course_chapters c ON c.id = v.chapter_id WHERE c.course_id = ${courseId} ORDER BY v.sort_order`,
    );
    expect(vids.rows.map((v) => [v.status, v.is_free_preview, v.duration_seconds])).toEqual([
      ['awaiting_source', true, 750],
      ['awaiting_source', false, 600],
    ]);
    await db.execute(sql`UPDATE products SET is_published = true WHERE id = ${courseId}`);
    await db.execute(sql`UPDATE course_videos SET status = 'ready', hls_path = 'x' WHERE id IN (${vids.rows[0]!.id}, ${vids.rows[1]!.id})`);
    const stranger = (await login(app, fakeMobile())).body;
    await db.execute(sql`UPDATE subscription_periods SET ends_at = now() - interval '4 hours', starts_at = now() - interval '2 days' WHERE user_id = ${stranger.user.id}`);
    await http().post(`/api/videos/${vids.rows[0]!.id}/playback`).set(bearer(stranger.token)).expect(200);
    await http().post(`/api/videos/${vids.rows[1]!.id}/playback`).set(bearer(stranger.token)).expect(402);
    await db.execute(sql`UPDATE products SET is_published = false WHERE id = ${courseId}`);

    // Imported prices are bigint: the admin list must still serialize (price as a Rial string).
    const content = await loginAsAdmin(app, ['content_admin']);
    const list = await http().get('/api/admin/courses').set(bearer(content.token)).expect(200);
    expect(list.body.find((c: { id: string }) => c.id === courseId).priceRial).toBe('500000');
  });

  it('clinical orders become published articles with Persian sections; images point to the new route', async () => {
    const res = await db.execute<{ title: string; sections: { heading: string; html: string }[]; status: string }>(
      sql`SELECT a.title, a.sections, a.status::text FROM clinical_articles a WHERE a.id = (SELECT entity_id FROM legacy_id_map WHERE collection = 'orders' AND legacy_id = ${ids.order})`,
    );
    const art = res.rows[0]!;
    expect(art.status).toBe('published');
    expect(art.sections[0]!.html).toContain('src="/api/media/legacy/uploads/order.png"');
  });

  it('admin user page shows what the person had in the previous system', async () => {
    const { token } = await loginAsAdmin(app, ['support_agent']);
    const buyerId = (await db.execute<{ id: string }>(sql`SELECT id FROM users WHERE mobile = ${buyer}`)).rows[0]!.id;
    const res = await http().get(`/api/admin/users/${buyerId}`).set(bearer(token)).expect(200);
    expect(res.body.legacy.records[0]).toMatchObject({ Major: 'پزشکی' });
    const types = res.body.legacy.purchases.map((p: { itemType: string }) => p.itemType);
    expect(types).toEqual(expect.arrayContaining(['membership_period', 'flashcard_deck', 'video_course', 'payment_membership']));
    const paid = res.body.legacy.purchases.find((p: { raw: { status?: string } }) => p.raw.status === 'paid');
    expect(paid).toMatchObject({ amountRial: '800000', raw: { refId: '123456789' } });
  });

  it('a partial export is reported, not fatal, and keeps earlier data', async () => {
    const partial = mkdtempSync(join(tmpdir(), 'tebyad-legacy-empty-'));
    const report = await new LegacyImporter(db, { dir: partial }).run();
    expect(report.warnings).toContain('customers.xlsx missing: no users imported');
    const kept = await db.execute(sql`SELECT count(*)::int AS n FROM search_logs WHERE scope = 'legacy'`);
    expect(kept.rows[0]).toEqual({ n: 1 });
  });
});
