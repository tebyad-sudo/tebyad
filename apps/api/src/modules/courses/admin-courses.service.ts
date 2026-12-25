import { readFile, rm } from 'node:fs/promises';
import { HttpStatus, Injectable } from '@nestjs/common';
import { asc, desc, eq, getTableColumns, inArray } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { courseChapters, courses, courseVideos, productEntitlements, products, quizQuestions, quizzes, videoProgress } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { hashedName, productPublicKey, productPublicUrl, sha256Hex } from '../catalog/product-files.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import { StorageProvider } from '../storage/storage.js';
import type { ChapterPatch, CourseInput, QuizInput, VideoPatch } from './courses.schemas.js';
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

  private async chapterRow(id: string) {
    const [ch] = await this.db.select().from(courseChapters).where(eq(courseChapters.id, id));
    if (!ch) throw new ApiError(HttpStatus.NOT_FOUND, 'CHAPTER_NOT_FOUND', 'فصل پیدا نشد');
    return ch;
  }

  async updateChapter(id: string, input: ChapterPatch, actor: Actor) {
    const before = await this.chapterRow(id);
    const [after] = await this.db
      .update(courseChapters)
      .set({ title: input.title === undefined ? before.title : sanitizePlain(input.title), sortOrder: input.sortOrder ?? before.sortOrder })
      .where(eq(courseChapters.id, id))
      .returning();
    await this.audit.log({ ...this.who(actor), action: 'chapter.update', entityType: 'course_chapter', entityId: id, before, after });
    return after!;
  }

  /** Only an empty chapter: its videos and quizzes would disappear with it. */
  async deleteChapter(id: string, actor: Actor) {
    const before = await this.chapterRow(id);
    const videos = await this.db.$count(courseVideos, eq(courseVideos.chapterId, id));
    const quizCount = await this.db.$count(quizzes, eq(quizzes.chapterId, id));
    if (videos + quizCount > 0) throw new ApiError(HttpStatus.CONFLICT, 'CHAPTER_NOT_EMPTY', 'این فصل ویدیو یا آزمون دارد؛ اول آن‌ها را جابه‌جا یا حذف کنید');
    await this.db.delete(courseChapters).where(eq(courseChapters.id, id));
    await this.audit.log({ ...this.who(actor), action: 'chapter.delete', entityType: 'course_chapter', entityId: id, before });
    return { deleted: true };
  }

  private async videoRow(id: string) {
    const [row] = await this.db
      .select({ video: getTableColumns(courseVideos), courseId: courseChapters.courseId })
      .from(courseVideos)
      .innerJoin(courseChapters, eq(courseChapters.id, courseVideos.chapterId))
      .where(eq(courseVideos.id, id));
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'VIDEO_NOT_FOUND', 'ویدیو پیدا نشد');
    return row;
  }

  async updateVideo(id: string, input: VideoPatch, actor: Actor) {
    const { video: before, courseId } = await this.videoRow(id);
    if (input.chapterId && (await this.chapterRow(input.chapterId)).courseId !== courseId) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'CHAPTER_OTHER_COURSE', 'فصل انتخاب‌شده در همین دوره نیست');
    }
    const [after] = await this.db
      .update(courseVideos)
      .set({
        title: input.title === undefined ? before.title : sanitizePlain(input.title),
        sortOrder: input.sortOrder ?? before.sortOrder,
        isFreePreview: input.isFreePreview ?? before.isFreePreview,
        chapterId: input.chapterId ?? before.chapterId,
        updatedAt: new Date(),
      })
      .where(eq(courseVideos.id, id))
      .returning();
    await this.audit.log({ ...this.who(actor), action: 'video.update', entityType: 'course_video', entityId: id, before, after });
    return after!;
  }

  /** Refused once a user has watched it: their progress and certificate would silently change. */
  async deleteVideo(id: string, actor: Actor) {
    const { video: before } = await this.videoRow(id);
    if (before.status === 'processing') throw new ApiError(HttpStatus.CONFLICT, 'VIDEO_PROCESSING', 'این ویدیو در حال پردازش است؛ بعد از پایان پردازش حذف کنید');
    const watched = await this.db.$count(videoProgress, eq(videoProgress.videoId, id));
    const quizCount = await this.db.$count(quizzes, eq(quizzes.videoId, id));
    if (watched + quizCount > 0) throw new ApiError(HttpStatus.CONFLICT, 'VIDEO_IN_USE', 'کاربران این ویدیو را دیده‌اند یا آزمون دارد؛ به‌جای حذف، آن را ویرایش یا جابه‌جا کنید');
    await this.db.delete(courseVideos).where(eq(courseVideos.id, id));
    await this.audit.log({ ...this.who(actor), action: 'video.delete', entityType: 'course_video', entityId: id, before });
    return { deleted: true };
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

  /** Thumbnail of one video; public like the course cover. */
  async setPoster(videoId: string, file: { path: string; originalname: string }, actor: Actor) {
    try {
      const [v] = await this.db
        .select({ courseId: courseChapters.courseId, posterPath: courseVideos.posterPath })
        .from(courseVideos)
        .innerJoin(courseChapters, eq(courseChapters.id, courseVideos.chapterId))
        .where(eq(courseVideos.id, videoId));
      if (!v) throw new ApiError(HttpStatus.NOT_FOUND, 'VIDEO_NOT_FOUND', 'ویدیو پیدا نشد');
      const name = hashedName('image', file.originalname, sha256Hex(await readFile(file.path)));
      await this.storage.putFile(productPublicKey(v.courseId, name), file.path);
      const posterPath = productPublicUrl(v.courseId, name);
      await this.db.update(courseVideos).set({ posterPath }).where(eq(courseVideos.id, videoId));
      await this.audit.log({ ...this.who(actor), action: 'video.poster', entityType: 'course_video', entityId: videoId, before: { posterPath: v.posterPath }, after: { posterPath } });
      return { posterPath };
    } finally {
      await rm(file.path, { force: true });
    }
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
