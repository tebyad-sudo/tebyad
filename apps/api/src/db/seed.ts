/**
 * Development seed with FAKE sample data only. Usage: `pnpm db:seed`.
 *
 * Never put real users, real prices or real clinical content here. All
 * articles are placeholders marked «نمونه» and are NOT medical guidance.
 * Safe to run repeatedly (upserts by natural keys).
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { tomanToRial } from '@tebyad/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { buildSearchColumns, type ArticleSection } from '../modules/clinical/search-text.js';
import * as s from './schema/index.js';

export async function seed(databaseUrl: string) {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const db = drizzle(pool, { schema: s });
  try {
    // --- clinical categories (tree) ---
    const cat = async (slug: string, title: string, parentId: string | null, sortOrder: number) => {
      const [row] = await db
        .insert(s.clinicalCategories)
        .values({ slug, title, parentId, sortOrder })
        .onConflictDoUpdate({ target: s.clinicalCategories.slug, set: { title, parentId, sortOrder } })
        .returning({ id: s.clinicalCategories.id });
      return row!.id;
    };
    const cardio = await cat('cardiology', 'قلب و عروق (نمونه)', null, 1);
    const htn = await cat('hypertension', 'فشار خون (نمونه)', cardio, 1);
    const infect = await cat('infectious', 'عفونی (نمونه)', null, 2);
    const orders = await cat('orders', 'اوردرهای بالینی (نمونه)', null, 3);

    // --- placeholder articles ---
    const article = async (categoryId: string, title: string, summary: string, sections: ArticleSection[]) => {
      const [existing] = await db.select({ id: s.clinicalArticles.id }).from(s.clinicalArticles).where(eq(s.clinicalArticles.title, title));
      if (existing) return existing.id;
      const [row] = await db
        .insert(s.clinicalArticles)
        .values({
          categoryId,
          title,
          summary,
          sections,
          status: 'published',
          publishedAt: new Date(),
          ...buildSearchColumns(title, summary, sections),
        })
        .returning({ id: s.clinicalArticles.id });
      await db.insert(s.clinicalArticleRevisions).values({ articleId: row!.id, version: 1, title, summary, sections, changeNote: 'seed' });
      return row!.id;
    };
    const note = '<p>این متن نمونه برای توسعه است و توصیه پزشکی نیست.</p>';
    await article(htn, 'رویکرد به فشار خون بالا (نمونه)', 'متن نمونه برای آزمایش جستجوی فارسی.', [
      { heading: 'تعریف', html: `<p>تعریف نمونه فشار خون بالا برای آزمون جستجو.</p>${note}` },
      { heading: 'اقدامات اولیه', html: `<p>اقدامات نمونه؛ درمان دارویی و غیردارویی.</p>${note}` },
    ]);
    await article(infect, 'پنومونی اکتسابی از جامعه (نمونه)', 'متن نمونه برای آزمایش.', [
      { heading: 'علائم', html: `<p>تب، سرفه و تنگی نفس (نمونه).</p>${note}` },
    ]);
    await article(orders, 'اوردر نمونه بستری', 'اوردر ساختگی برای آزمون حالت آفلاین.', [
      { heading: 'اوردر', html: `<ul><li>مورد نمونه ۱</li><li>مورد نمونه ۲</li></ul>${note}` },
    ]);

    // --- the four plans (owner 12-25, DEC-083). Prices in toman; finance can change them in the panel. ---
    const plan = async (code: string, title: string, durationDays: number, toman: number, sortOrder: number) => {
      const [p] = await db
        .insert(s.subscriptionPlans)
        .values({ code, title, durationDays, sortOrder })
        .onConflictDoUpdate({ target: s.subscriptionPlans.code, set: { title, durationDays, sortOrder } })
        .returning({ id: s.subscriptionPlans.id });
      const existing = await db.select().from(s.planPrices).where(eq(s.planPrices.planId, p!.id));
      if (existing.length === 0) await db.insert(s.planPrices).values({ planId: p!.id, priceRial: tomanToRial(toman) });
    };
    await plan('monthly', 'اشتراک یک‌ماهه', 30, 250_000, 1);
    await plan('quarterly', 'اشتراک سه‌ماهه', 90, 700_000, 2);
    await plan('semiannual', 'اشتراک شش‌ماهه', 180, 1_200_000, 3);
    await plan('yearly', 'اشتراک یک‌ساله', 365, 2_000_000, 4);

    // --- lessons + a tiny sample exam ---
    for (const [i, title] of ['داخلی (نمونه)', 'اطفال (نمونه)', 'جراحی (نمونه)'].entries()) {
      await db.insert(s.lessons).values({ title, sortOrder: i }).onConflictDoNothing();
    }
    const [examExists] = await db.select({ id: s.exams.id }).from(s.exams).where(eq(s.exams.title, 'آزمون نمونه'));
    if (!examExists) {
      const [lesson] = await db.select({ id: s.lessons.id }).from(s.lessons).limit(1);
      const [exam] = await db
        .insert(s.exams)
        .values({ title: 'آزمون نمونه', source: 'authored', pointsPerQuestion: 3, passScore: null, isPublished: true })
        .returning({ id: s.exams.id });
      for (let n = 1; n <= 3; n++) {
        const [q] = await db
          .insert(s.questions)
          .values({
            source: 'authored',
            examId: exam!.id,
            positionInExam: n,
            lessonId: lesson!.id,
            difficulty: n,
            stemHtml: `<p>سؤال نمونه شماره ${n}؟</p>`,
            explanationHtml: '<p>پاسخ تشریحی نمونه.</p>',
            isPublished: true,
          })
          .returning({ id: s.questions.id });
        await db.insert(s.questionOptions).values(
          [1, 2, 3, 4].map((pos) => ({ questionId: q!.id, position: pos, bodyHtml: `گزینه ${pos}`, isCorrect: pos === 1 })),
        );
      }
    }

    await seedCatalog(db);

    // --- a fake admin user (mobile is not a real number) ---
    const [admin] = await db
      .insert(s.users)
      .values({ mobile: '09120000000', firstName: 'ادمین', lastName: 'نمونه', academicLevel: 'سایر', profileCompletedAt: new Date() })
      .onConflictDoUpdate({ target: s.users.mobile, set: { firstName: 'ادمین' } })
      .returning({ id: s.users.id });
    await db.insert(s.userRoles).values({ userId: admin!.id, role: 'super_admin' }).onConflictDoNothing();
  } finally {
    await pool.end();
  }
}

type SeedDb = ReturnType<typeof drizzle<typeof s>>;

/**
 * Sample catalog (DEC-067): for every kind one free product and one sold with a
 * sale that ends in 7 days and one-year access. Everything is marked «(نمونه)»
 * and is replaced with real content before launch. Upserts by slug.
 */
async function seedCatalog(db: SeedDb) {
  const day = 86_400_000;
  const saleEnds = new Date(Date.now() + 7 * day);
  const product = async (v: {
    kind: (typeof s.productKind.enumValues)[number];
    slug: string;
    title: string;
    summary: string;
    paid: boolean;
    sortOrder: number;
  }) => {
    const values = {
      kind: v.kind,
      slug: v.slug,
      title: v.title,
      summary: v.summary,
      description: '<p>این محصول نمونه برای آزمایش است و پیش از انتشار با محتوای واقعی جایگزین می‌شود.</p>',
      accessMode: v.paid ? ('subscription_or_purchase' as const) : ('free' as const),
      priceRial: v.paid ? tomanToRial(300_000) : null,
      salePriceRial: v.paid ? tomanToRial(200_000) : null,
      saleEndsAt: v.paid ? saleEnds : null,
      accessDays: v.paid ? 365 : null,
      isPublished: true,
      sortOrder: v.sortOrder,
      updatedAt: new Date(),
    };
    const [row] = await db.insert(s.products).values(values).onConflictDoUpdate({ target: s.products.slug, set: values }).returning({ id: s.products.id });
    return row!.id;
  };

  for (const [i, paid] of [false, true].entries()) {
    const tag = paid ? 'ویژه' : 'رایگان';
    for (const kind of ['course', 'channel'] as const) {
      const id = await product({
        kind,
        slug: `sample-${kind}-${paid ? 'paid' : 'free'}`,
        title: `${kind === 'course' ? 'دوره' : 'کانال'} ${tag} (نمونه)`,
        summary: 'ویدیوها پس از دریافت فایل‌های نمونه اضافه می‌شوند.',
        paid,
        sortOrder: i,
      });
      await db.insert(s.courses).values({ id }).onConflictDoNothing();
    }

    const book = await product({ kind: 'book', slug: `sample-book-${paid ? 'paid' : 'free'}`, title: `کتاب ${tag} (نمونه)`, summary: 'کتاب نمونه با لینک بیرونی.', paid, sortOrder: i });
    const bookValues = { author: 'نویسنده نمونه', publisher: 'ناشر نمونه', pages: 120, fileKey: null, fileUrl: 'https://example.com/sample.pdf' };
    await db.insert(s.books).values({ id: book, ...bookValues }).onConflictDoUpdate({ target: s.books.id, set: bookValues });

    const podcast = await product({ kind: 'podcast', slug: `sample-podcast-${paid ? 'paid' : 'free'}`, title: `پادکست ${tag} (نمونه)`, summary: 'سه قسمت کوتاه بی‌صدا برای آزمایش پخش.', paid, sortOrder: i });
    await db.insert(s.podcasts).values({ id: podcast, host: 'میزبان نمونه' }).onConflictDoNothing();
    const audio = await sampleAudio(podcast);
    const existing = await db.select({ id: s.podcastEpisodes.id }).from(s.podcastEpisodes).where(eq(s.podcastEpisodes.podcastId, podcast));
    if (existing.length === 0) {
      await db.insert(s.podcastEpisodes).values(
        [1, 2, 3].map((n) => ({ podcastId: podcast, title: `قسمت ${n} (نمونه)`, durationSeconds: 2, audioKey: audio, isFreePreview: n === 1, sortOrder: n })),
      );
    }

    // A sample deck shell (cards come from an Anki import).
    const deck = await product({ kind: 'flashcard_deck', slug: `sample-deck-${paid ? 'paid' : 'free'}`, title: `فلش‌کارت ${tag} (نمونه)`, summary: 'کارت‌ها با ورود فایل Anki اضافه می‌شوند.', paid, sortOrder: 100 + i });
    await db.insert(s.flashcardDecks).values({ id: deck, sourceFileName: 'seed' }).onConflictDoNothing();
  }
}

/** Two seconds of silence stored like an admin upload; returns the storage key. */
async function sampleAudio(productId: string): Promise<string> {
  const data = await readFile(new URL('./seed-assets/silence-2s.mp3', import.meta.url));
  const key = `products/${productId}/${createHash('sha256').update(data).digest('hex').slice(0, 32)}.mp3`;
  const full = resolve(process.env.STORAGE_DIR ?? './data/storage', key);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, data);
  return key;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  await seed(url);
  console.log('seed done');
}
