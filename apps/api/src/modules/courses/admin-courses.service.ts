import { rm } from 'node:fs/promises';
import { HttpStatus, Injectable } from '@nestjs/common';
import { asc, desc, eq, getTableColumns, inArray } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { courseChapters, courses, courseVideos, productEntitlements, products, quizQuestions, quizzes } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import { StorageProvider } from '../storage/storage.js';
import type { CourseInput, QuizInput } from './courses.schemas.js';
import { videoKeys } from './video-transcoder.js';

type Actor = { userId: string; ip: string | null };

/** Money is bigint in the database; JSON gets a string (same as payments and wallet). */
function courseView<T extends { priceRial: bigint | null; salePriceRial: bigint | null }>(c: T) {
  return { ...c, priceRial: c.priceRial?.toString() ?? null, salePriceRial: c.salePriceRial?.toString() ?? null };
}

/**
 * Content admin for video products (courses and Tebtube channels): chapters,
 * video uploads (→ transcode job), quizzes, manual grants. Price, access mode,
 * cover and sale window are edited in the catalog admin (ADR-0015).
 */
@Injectable()
export class AdminCoursesService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly storage: StorageProvider,
  ) {}

  private who(a: Actor) {
    return { actorUserId: a.userId, ip: a.ip };
  }

  private courseRows() {
    return this.db
      .select({ ...getTableColumns(products), certificateThresholdPercent: courses.certificateThresholdPercent })
      .from(products)
      .innerJoin(courses, eq(courses.id, products.id));
  }

  private async one(id: string) {
    const [course] = await this.courseRows().where(eq(products.id, id));
    if (!course) throw new ApiError(HttpStatus.NOT_FOUND, 'COURSE_NOT_FOUND', 'دوره پیدا نشد');
    return course;
  }

  async list() {
    return (await this.courseRows().orderBy(desc(products.createdAt))).map(courseView);
  }

  /** Full tree for the editor, including videos that are still processing or failed. */
  async get(id: string) {
    const course = await this.one(id);
    const chapters = await this.db.select().from(courseChapters).where(eq(courseChapters.courseId, id)).orderBy(asc(courseChapters.sortOrder));
    const ids = chapters.map((c) => c.id);
    const videos = ids.length ? await this.db.select().from(courseVideos).where(inArray(courseVideos.chapterId, ids)).orderBy(asc(courseVideos.sortOrder)) : [];
    const qz = await this.db.select().from(quizzes).where(eq(quizzes.courseId, id));
    return { ...courseView(course), chapters: chapters.map((c) => ({ ...c, videos: videos.filter((v) => v.chapterId === c.id) })), quizzes: qz };
  }

  private clean(input: CourseInput) {
    return {
      slug: input.slug,
      title: sanitizePlain(input.title),
      description: input.description ? sanitizeRichHtml(input.description) : null,
      isPublished: input.isPublished,
    };
  }

  async create(input: CourseInput, actor: Actor) {
    const id = await this.db.transaction(async (tx) => {
      const [p] = await tx.insert(products).values({ ...this.clean(input), kind: input.kind }).onConflictDoNothing().returning({ id: products.id });
      if (!p) throw new ApiError(HttpStatus.CONFLICT, 'COURSE_SLUG_EXISTS', 'دوره‌ای با این نشانی وجود دارد');
      await tx.insert(courses).values({ id: p.id, certificateThresholdPercent: input.certificateThresholdPercent });
      return p.id;
    });
    const row = await this.one(id);
    await this.audit.log({ ...this.who(actor), action: 'course.create', entityType: 'course', entityId: id, after: courseView(row) });
    return courseView(row);
  }

  async update(id: string, input: CourseInput, actor: Actor) {
    const before = await this.one(id);
    try {
      await this.db.transaction(async (tx) => {
        await tx.update(products).set({ ...this.clean(input), kind: input.kind, updatedAt: new Date() }).where(eq(products.id, id));
        await tx.update(courses).set({ certificateThresholdPercent: input.certificateThresholdPercent, updatedAt: new Date() }).where(eq(courses.id, id));
      });
    } catch (e) {
      if ((e as { cause?: { code?: string } }).cause?.code === '23505' || (e as { code?: string }).code === '23505') {
        throw new ApiError(HttpStatus.CONFLICT, 'COURSE_SLUG_EXISTS', 'دوره‌ای با این نشانی وجود دارد');
      }
      throw e;
    }
    const after = await this.one(id);
    await this.audit.log({ ...this.who(actor), action: 'course.update', entityType: 'course', entityId: id, before: courseView(before), after: courseView(after) });
    return courseView(after);
  }

  async addChapter(courseId: string, title: string, sortOrder: number, actor: Actor) {
    await this.one(courseId);
    const [row] = await this.db.insert(courseChapters).values({ courseId, title: sanitizePlain(title), sortOrder }).returning();
    await this.audit.log({ ...this.who(actor), action: 'chapter.create', entityType: 'course_chapter', entityId: row!.id, after: row });
    return row!;
  }

  /** Stores the uploaded file and queues HLS transcoding in the worker. */
  async addVideo(input: { chapterId: string; title: string; sortOrder: number }, file: { path: string; originalname: string }, actor: Actor) {
    try {
      return await this.storeVideo(input, file, actor);
    } finally {
      // Moved into storage on success; on any failure the temp file (up to 8 GB) must not stay.
      await rm(file.path, { force: true });
    }
  }

  private async storeVideo(input: { chapterId: string; title: string; sortOrder: number }, file: { path: string; originalname: string }, actor: Actor) {
    const [ch] = await this.db.select({ id: courseChapters.id }).from(courseChapters).where(eq(courseChapters.id, input.chapterId));
    if (!ch) throw new ApiError(HttpStatus.NOT_FOUND, 'CHAPTER_NOT_FOUND', 'فصل پیدا نشد');
    const ext = (file.originalname.split('.').pop() ?? 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
    const [video] = await this.db.insert(courseVideos).values({ chapterId: input.chapterId, title: sanitizePlain(input.title), sortOrder: input.sortOrder }).returning();
    const key = videoKeys.source(video!.id, ext);
    await this.storage.putFile(key, file.path);
    await this.db.update(courseVideos).set({ sourcePath: key }).where(eq(courseVideos.id, video!.id));
    await this.jobs.send(QUEUES.videoTranscode, { videoId: video!.id }, { singletonKey: video!.id, expireInSeconds: 6 * 3600, retryLimit: 2 });
    await this.audit.log({ ...this.who(actor), action: 'video.upload', entityType: 'course_video', entityId: video!.id, after: { title: input.title, file: file.originalname } });
    return { ...video!, sourcePath: key };
  }

  async retranscode(videoId: string) {
    const [v] = await this.db.select({ id: courseVideos.id }).from(courseVideos).where(eq(courseVideos.id, videoId));
    if (!v) throw new ApiError(HttpStatus.NOT_FOUND, 'VIDEO_NOT_FOUND', 'ویدیو پیدا نشد');
    await this.jobs.send(QUEUES.videoTranscode, { videoId }, { singletonKey: videoId, expireInSeconds: 6 * 3600, retryLimit: 2 });
    return { queued: true };
  }

  async addQuiz(courseId: string, input: QuizInput, actor: Actor) {
    await this.one(courseId);
    return this.db.transaction(async (tx) => {
      const maxScore = input.questions.reduce((s, q) => s + q.points, 0);
      const [quiz] = await tx
        .insert(quizzes)
        .values({
          courseId,
          chapterId: input.chapterId ?? null,
          videoId: input.videoId ?? null,
          atSecond: input.videoId ? (input.atSecond ?? null) : null,
          title: sanitizePlain(input.title),
          maxScore,
          maxAttempts: input.maxAttempts ?? null,
        })
        .returning();
      await tx.insert(quizQuestions).values(
        input.questions.map((q, i) => ({
          quizId: quiz!.id,
          position: i + 1,
          stemHtml: sanitizeRichHtml(q.stemHtml),
          options: q.options.map(sanitizePlain),
          correctIndex: q.correctIndex,
          points: q.points,
        })),
      );
      await this.audit.log({ ...this.who(actor), action: 'quiz.create', entityType: 'quiz', entityId: quiz!.id, after: { ...quiz, questions: input.questions.length } }, tx);
      return quiz!;
    });
  }

  async enroll(courseId: string, userId: string, actor: Actor) {
    await this.one(courseId);
    // A manual grant is permanent and replaces a time-limited purchase.
    await this.db
      .insert(productEntitlements)
      .values({ productId: courseId, userId, source: 'admin_grant', endsAt: null })
      .onConflictDoUpdate({ target: [productEntitlements.userId, productEntitlements.productId], set: { endsAt: null, updatedAt: new Date() } });
    await this.audit.log({ ...this.who(actor), action: 'course.enroll', entityType: 'course', entityId: courseId, after: { userId } });
    return { enrolled: true };
  }
}
