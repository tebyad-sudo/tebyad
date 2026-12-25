import { randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { evaluateCertificate } from '@tebyad/shared';
import { and, asc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import { hmac } from '../../common/crypto.js';
import { hlsLinkSignature } from './hls-link.js';
import { ApiError } from '../../common/errors.js';
import { ENV, type Env } from '../../config/env.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import {
  certificates,
  courseChapters,
  courses,
  products,
  courseVideos,
  quizAttempts,
  quizQuestions,
  quizzes,
  users,
  videoProgress,
} from '../../db/schema/index.js';
import { AccessService } from '../common-access.js';
import { CertificateRenderer } from './certificate-renderer.js';

/** Products whose content is chapters of videos (a course, or a Tebtube channel). */
const VIDEO_KINDS = ['course', 'channel'] as const;

/** Extra seconds allowed per progress report beyond wall-clock time (network jitter). */
const PROGRESS_SLACK_SECONDS = 5;
/** The first report of a video has no earlier one to measure from; the player reports every 15 seconds. */
const FIRST_REPORT_SECONDS = 15;

/**
 * Learner side of courses (DEC-040..044): catalogue, playback links, watch
 * progress, quizzes and certificates.
 *
 * A course is a product of kind 'course' (ADR-0015): title, slug, cover, price and
 * access mode live on `products`; who may watch is AccessService.productAccess.
 */
@Injectable()
export class CoursesService {
  private readonly log = new Logger(CoursesService.name);

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly access: AccessService,
    private readonly renderer: CertificateRenderer,
  ) {}

  list() {
    return this.db
      .select({ id: products.id, slug: products.slug, title: products.title, description: products.description, coverUrl: products.coverPath })
      .from(products)
      .where(and(inArray(products.kind, VIDEO_KINDS), eq(products.isPublished, true), isNull(products.deletedAt)))
      .orderBy(asc(products.sortOrder), asc(products.title));
  }

  /**
   * A published course. A soft-deleted one stays reachable only for users who own
   * it (DEC-066: removing a product from the shop never takes it from buyers).
   */
  private async publishedCourse(userId: string, by: { id?: string; slug?: string }) {
    const [c] = await this.db
      .select({ ...getTableColumns(products), certificateThresholdPercent: courses.certificateThresholdPercent })
      .from(products)
      .innerJoin(courses, eq(courses.id, products.id))
      .where(and(inArray(products.kind, VIDEO_KINDS), by.id ? eq(products.id, by.id) : eq(products.slug, by.slug!), eq(products.isPublished, true)));
    if (!c || (c.deletedAt && (await this.access.productAccess(userId, c.id)).reason !== 'owned')) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'COURSE_NOT_FOUND', 'دوره پیدا نشد');
    }
    return c;
  }

  async hasAccess(userId: string, courseId: string): Promise<boolean> {
    return (await this.access.productAccess(userId, courseId)).canUse;
  }

  private async requireAccess(userId: string, courseId: string) {
    await this.access.requireProduct(userId, courseId);
  }

  /** Course page: chapters → videos (ready only) and quizzes, with the caller's progress. */
  async detail(userId: string, slug: string) {
    const course = await this.publishedCourse(userId, { slug });
    const chapters = await this.db
      .select({ id: courseChapters.id, title: courseChapters.title })
      .from(courseChapters)
      .where(eq(courseChapters.courseId, course.id))
      .orderBy(asc(courseChapters.sortOrder), asc(courseChapters.createdAt));
    const chapterIds = chapters.map((c) => c.id);
    const videos =
      chapterIds.length === 0
        ? []
        : await this.db
            .select({
              id: courseVideos.id,
              chapterId: courseVideos.chapterId,
              title: courseVideos.title,
              durationSeconds: courseVideos.durationSeconds,
              isFreePreview: courseVideos.isFreePreview,
              description: courseVideos.description,
              posterUrl: courseVideos.posterPath,
              lastPositionSeconds: videoProgress.lastPositionSeconds,
              completedAt: videoProgress.completedAt,
            })
            .from(courseVideos)
            .leftJoin(videoProgress, and(eq(videoProgress.videoId, courseVideos.id), eq(videoProgress.userId, userId)))
            .where(and(inArray(courseVideos.chapterId, chapterIds), eq(courseVideos.status, 'ready')))
            .orderBy(asc(courseVideos.sortOrder), asc(courseVideos.createdAt));
    const quizRows = await this.db
      .select({ id: quizzes.id, chapterId: quizzes.chapterId, videoId: quizzes.videoId, atSecond: quizzes.atSecond, title: quizzes.title, maxScore: quizzes.maxScore })
      .from(quizzes)
      .where(eq(quizzes.courseId, course.id));
    const certificate = await this.certificateStatus(userId, course.id);
    return {
      id: course.id,
      slug: course.slug,
      title: course.title,
      description: course.description,
      coverUrl: course.coverPath,
      hasAccess: await this.hasAccess(userId, course.id),
      chapters: chapters.map((ch) => ({
        ...ch,
        videos: videos
          .filter((v) => v.chapterId === ch.id)
          .map(({ chapterId: _c, ...v }) => ({
            ...v,
            lastPositionSeconds: v.lastPositionSeconds ?? 0,
            completed: v.completedAt !== null && v.completedAt !== undefined,
            quizzes: quizRows.filter((q) => q.videoId === v.id).map((q) => ({ id: q.id, title: q.title, atSecond: q.atSecond })),
          })),
        quizzes: quizRows.filter((q) => q.videoId === null && q.chapterId === ch.id).map((q) => ({ id: q.id, title: q.title })),
      })),
      certificate,
    };
  }

  private async videoWithCourse(videoId: string) {
    const [row] = await this.db
      .select({ video: courseVideos, courseId: products.id })
      .from(courseVideos)
      .innerJoin(courseChapters, eq(courseChapters.id, courseVideos.chapterId))
      .innerJoin(products, eq(products.id, courseChapters.courseId))
      .where(and(eq(courseVideos.id, videoId), eq(products.isPublished, true)));
    if (!row || row.video.status !== 'ready') throw new ApiError(HttpStatus.NOT_FOUND, 'VIDEO_NOT_FOUND', 'ویدیو پیدا نشد');
    return row;
  }

  // ------------------------------------------------------------ playback

  private sign(videoId: string, userId: string, exp: number) {
    const secret = this.env.HLS_LINK_SECRET ?? hmac(this.env.AUTH_PEPPER, 'hls-link-secret');
    return hlsLinkSignature(secret, videoId, userId, exp);
  }

  /**
   * Short-lived playback link (DEC-043). The token is part of the path so the
   * relative segment and key URLs inside the playlists carry it automatically.
   * The watermark text (the viewer's own mobile) is drawn over the player by the client.
   */
  async playback(userId: string, videoId: string) {
    const { video, courseId } = await this.videoWithCourse(videoId);
    // Free sample episodes (legacy «دمو») play for every logged-in user.
    if (!video.isFreePreview) await this.requireAccess(userId, courseId);
    const exp = Math.floor(Date.now() / 1000) + this.env.HLS_TOKEN_TTL_SECONDS;
    const token = `${exp}.${userId}.${this.sign(videoId, userId, exp)}`; // see hlsLinkSignature
    const [u] = await this.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, userId));
    const [progress] = await this.db
      .select({ lastPositionSeconds: videoProgress.lastPositionSeconds })
      .from(videoProgress)
      .where(and(eq(videoProgress.userId, userId), eq(videoProgress.videoId, videoId)));
    return {
      url: `/api/media/hls/${videoId}/${token}/master.m3u8`,
      expiresAt: new Date(exp * 1000).toISOString(),
      watermark: u!.mobile,
      durationSeconds: video.durationSeconds,
      resumeAtSeconds: progress?.lastPositionSeconds ?? 0,
    };
  }

  /** Validates a playback token from the URL. Returns false when expired or forged. */
  verifyToken(videoId: string, token: string): boolean {
    const [expStr, userId, sig] = token.split('.');
    const exp = Number(expStr);
    if (!userId || !sig || !Number.isInteger(exp) || exp < Date.now() / 1000) return false;
    if (!/^[A-Za-z0-9_-]{22}$/.test(sig)) return false;
    const expected = Buffer.from(this.sign(videoId, userId, exp));
    const given = Buffer.from(sig);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /**
   * Watch progress. `secondsWatched` is what the player actually played since the
   * last report; the server caps it by wall-clock time so skipping to the end does
   * not count as watching (DEC-042 needs "watched completely").
   */
  async progress(userId: string, videoId: string, dto: { positionSeconds: number; secondsWatched: number }) {
    const { video, courseId } = await this.videoWithCourse(videoId);
    if (!video.isFreePreview) await this.requireAccess(userId, courseId);
    const duration = video.durationSeconds ?? 0;
    const position = Math.min(dto.positionSeconds, duration);
    return this.db.transaction(async (tx) => {
      const first = await tx.insert(videoProgress).values({ userId, videoId, watchedSeconds: 0, lastPositionSeconds: 0 }).onConflictDoNothing().returning({ videoId: videoProgress.videoId });
      const [cur] = await tx
        .select()
        .from(videoProgress)
        .where(and(eq(videoProgress.userId, userId), eq(videoProgress.videoId, videoId)))
        .for('update');
      const elapsed = Math.max(0, Math.floor((Date.now() - cur!.updatedAt.getTime()) / 1000));
      // The slack shrinks with the interval, so many quick reports cannot add it up into a full watch.
      const slack = first.length > 0 ? FIRST_REPORT_SECONDS : Math.min(PROGRESS_SLACK_SECONDS, Math.floor(elapsed / 2));
      const watched = Math.min(duration, cur!.watchedSeconds + Math.min(dto.secondsWatched, elapsed + slack));
      const done = cur!.completedAt ?? (duration > 0 && watched >= duration * this.env.VIDEO_COMPLETE_RATIO ? new Date() : null);
      await tx
        .update(videoProgress)
        .set({ watchedSeconds: watched, lastPositionSeconds: position, completedAt: done, updatedAt: new Date() })
        .where(and(eq(videoProgress.userId, userId), eq(videoProgress.videoId, videoId)));
      return { watchedSeconds: watched, completed: done !== null };
    });
  }

  // ------------------------------------------------------------ quizzes

  private async quizWithCourse(quizId: string) {
    const [q] = await this.db
      .select({ quiz: quizzes })
      .from(quizzes)
      .innerJoin(products, eq(products.id, quizzes.courseId))
      .where(and(eq(quizzes.id, quizId), eq(products.isPublished, true)));
    if (!q) throw new ApiError(HttpStatus.NOT_FOUND, 'QUIZ_NOT_FOUND', 'آزمونک پیدا نشد');
    return q.quiz;
  }

  async quiz(userId: string, quizId: string) {
    const quiz = await this.quizWithCourse(quizId);
    await this.requireAccess(userId, quiz.courseId);
    const qs = await this.db
      .select({ id: quizQuestions.id, position: quizQuestions.position, stemHtml: quizQuestions.stemHtml, options: quizQuestions.options, points: quizQuestions.points })
      .from(quizQuestions)
      .where(eq(quizQuestions.quizId, quizId))
      .orderBy(asc(quizQuestions.position));
    const attempts = await this.db
      .select({ score: quizAttempts.score, maxScore: quizAttempts.maxScore, submittedAt: quizAttempts.submittedAt })
      .from(quizAttempts)
      .where(and(eq(quizAttempts.userId, userId), eq(quizAttempts.quizId, quizId)))
      .orderBy(asc(quizAttempts.submittedAt));
    return { id: quiz.id, title: quiz.title, maxScore: quiz.maxScore, maxAttempts: quiz.maxAttempts, questions: qs, attempts };
  }

  /**
   * Scores a quiz. Results never block watching (DEC-042). Retakes are allowed up
   * to the quiz's maxAttempts (null = unlimited); a per-user lock keeps two
   * parallel submits from both slipping under the limit.
   */
  async submitQuiz(userId: string, quizId: string, answers: (number | null)[]) {
    const quiz = await this.quizWithCourse(quizId);
    await this.requireAccess(userId, quiz.courseId);
    const qs = await this.db.select().from(quizQuestions).where(eq(quizQuestions.quizId, quizId)).orderBy(asc(quizQuestions.position));
    if (answers.length !== qs.length) throw new ApiError(HttpStatus.BAD_REQUEST, 'ANSWER_COUNT', 'تعداد پاسخ‌ها با سؤال‌ها برابر نیست');
    let score = 0;
    const review = qs.map((q, i) => {
      const correct = answers[i] === q.correctIndex;
      if (correct) score += q.points;
      return { questionId: q.id, selected: answers[i] ?? null, correctIndex: q.correctIndex, correct };
    });
    const maxScore = qs.reduce((s, q) => s + q.points, 0);
    await this.db.transaction(async (tx) => {
      if (quiz.maxAttempts !== null) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`quiz:${quizId}:${userId}`}))`);
        const [used] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(quizAttempts)
          .where(and(eq(quizAttempts.userId, userId), eq(quizAttempts.quizId, quizId)));
        if (used!.n >= quiz.maxAttempts) {
          throw new ApiError(HttpStatus.CONFLICT, 'ATTEMPTS_EXHAUSTED', 'تعداد دفعات مجاز این آزمونک تمام شده است', { maxAttempts: quiz.maxAttempts });
        }
      }
      await tx.insert(quizAttempts).values({ userId, quizId, score, maxScore, answers });
    });
    return { score, maxScore, review };
  }

  // ------------------------------------------------------------ certificates

  async certificateStatus(userId: string, courseId: string) {
    const course = await this.publishedCourse(userId, { id: courseId });
    const quizRows = await this.db.select({ quizId: quizzes.id, maxScore: quizzes.maxScore }).from(quizzes).where(eq(quizzes.courseId, courseId));
    const attempts =
      quizRows.length === 0
        ? []
        : await this.db
            .select({ quizId: quizAttempts.quizId, score: quizAttempts.score, maxScore: quizAttempts.maxScore, submittedAt: quizAttempts.submittedAt })
            .from(quizAttempts)
            .where(and(eq(quizAttempts.userId, userId), inArray(quizAttempts.quizId, quizRows.map((q) => q.quizId))));
    const [videos] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        completed: sql<number>`count(${videoProgress.completedAt})::int`,
      })
      .from(courseVideos)
      .innerJoin(courseChapters, eq(courseChapters.id, courseVideos.chapterId))
      .leftJoin(videoProgress, and(eq(videoProgress.videoId, courseVideos.id), eq(videoProgress.userId, userId)))
      .where(and(eq(courseChapters.courseId, courseId), eq(courseVideos.status, 'ready')));
    const decision = evaluateCertificate({
      quizzes: quizRows,
      attempts,
      totalVideos: videos!.total,
      completedVideos: videos!.completed,
      policy: this.env.CERTIFICATE_ATTEMPT_POLICY,
      thresholdPercent: course.certificateThresholdPercent,
    });
    const [issued] = await this.db
      .select({ id: certificates.id, serial: certificates.serial, issuedAt: certificates.issuedAt, hasPdf: sql<boolean>`${certificates.pdfPath} IS NOT NULL` })
      .from(certificates)
      .where(and(eq(certificates.userId, userId), eq(certificates.courseId, courseId)));
    return { ...decision, totalVideos: videos!.total, completedVideos: videos!.completed, thresholdPercent: course.certificateThresholdPercent, issued: issued ?? null };
  }

  /** Issues the certificate once (unique per user and course). The PDF is rendered when a renderer is configured. */
  async issueCertificate(userId: string, courseId: string) {
    const status = await this.certificateStatus(userId, courseId);
    if (status.issued?.hasPdf) return status.issued;
    // Issued earlier but the PDF failed (or there was no renderer then): try the PDF again.
    if (status.issued) return this.renderPdf(status.issued.id);
    if (!status.eligible) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'NOT_ELIGIBLE', 'شرایط دریافت گواهی هنوز کامل نشده است', { status });
    const [u] = await this.db.select({ first: users.firstName, last: users.lastName }).from(users).where(eq(users.id, userId));
    if (!u?.first?.trim() || !u.last?.trim()) {
      throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'PROFILE_NAME_REQUIRED', 'برای صدور گواهی ابتدا نام و نام خانوادگی را در حساب کاربری کامل کنید');
    }
    const serial = `TB-${new Date().getFullYear()}-${randomBytes(5).toString('hex').toUpperCase()}`;
    const [row] = await this.db
      .insert(certificates)
      .values({ userId, courseId, serial, scorePercent: status.scorePercent.toFixed(1) })
      .onConflictDoNothing()
      .returning();
    if (!row) return (await this.certificateStatus(userId, courseId)).issued!;
    return this.renderPdf(row.id);
  }

  private async renderPdf(certificateId: string) {
    try {
      await this.renderer.render(certificateId);
    } catch (e) {
      // The certificate exists; asking for it again renders the PDF again.
      this.log.error(`certificate ${certificateId} PDF failed: ${(e as Error).message}`);
    }
    const [after] = await this.db
      .select({ id: certificates.id, serial: certificates.serial, issuedAt: certificates.issuedAt, hasPdf: sql<boolean>`${certificates.pdfPath} IS NOT NULL` })
      .from(certificates)
      .where(eq(certificates.id, certificateId));
    return after!;
  }

  /** Public verification by serial (printed on the PDF). Shows only what the certificate shows. */
  async verify(serial: string) {
    const [row] = await this.db
      .select({ serial: certificates.serial, issuedAt: certificates.issuedAt, scorePercent: certificates.scorePercent, course: products.title, firstName: users.firstName, lastName: users.lastName })
      .from(certificates)
      .innerJoin(products, eq(products.id, certificates.courseId))
      .innerJoin(users, eq(users.id, certificates.userId))
      .where(eq(certificates.serial, serial));
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'CERTIFICATE_NOT_FOUND', 'گواهی با این شماره پیدا نشد');
    return { serial: row.serial, issuedAt: row.issuedAt, scorePercent: row.scorePercent, course: row.course, holder: `${row.firstName ?? ''} ${row.lastName ?? ''}`.trim() };
  }

  async certificatePdfKey(userId: string, certificateId: string): Promise<string> {
    const [row] = await this.db
      .select({ pdfPath: certificates.pdfPath })
      .from(certificates)
      .where(and(eq(certificates.id, certificateId), eq(certificates.userId, userId)));
    if (!row?.pdfPath) throw new ApiError(HttpStatus.NOT_FOUND, 'CERTIFICATE_PDF_NOT_FOUND', 'فایل گواهی آماده نیست');
    return row.pdfPath;
  }
}
