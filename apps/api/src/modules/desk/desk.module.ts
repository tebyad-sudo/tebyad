import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { InjectDb, type Db } from '../../db/database.module.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { SectionSearchController, SectionSearchService } from './section-search.js';
import { TEMPLATES, type TemplateName } from '../notifications/notifications.service.js';

export interface DeskSummary {
  bookmarks: { articleId: string; title: string; createdAt: string }[];
  courses: { courseId: string; slug: string; title: string; videos: number; completed: number; lastVideoId: string | null; lastVideoTitle: string | null; updatedAt: string }[];
  flashcards: { deckId: string; title: string; due: number; studiedPercent: number; masteredPercent: number }[];
  exams: { attemptId: string; title: string | null; kind: string; answered: number; total: number; lastActivityAt: string }[];
}

/**
 * «میز مطالعه» (reference spec §7.2): everything the user left half done, on one page:
 * a few clinical bookmarks, then courses being watched, flashcard decks on the desk and
 * exams not yet submitted. Read-only aggregation over the modules' own tables.
 */
@Injectable()
export class DeskService {
  constructor(@InjectDb() private readonly db: Db) {}

  /** In-app inbox with the text already rendered (profile «اعلان‌ها و صندوق پیام»). */
  async inbox(userId: string) {
    const r = await this.db.execute<{ id: string; template: string; payload: Record<string, unknown> | null; created_at: Date; read_at: Date | null }>(sql`
      SELECT id, template, payload, created_at, read_at FROM notifications
      WHERE user_id = ${userId} AND channel = 'in_app' ORDER BY created_at DESC LIMIT 100`);
    return r.rows.flatMap((n) => {
      const render = TEMPLATES[n.template as TemplateName];
      if (!render) return [];
      const m = render(n.payload ?? {});
      return [{ id: n.id, title: m.title, text: m.text, url: m.url ?? null, createdAt: new Date(n.created_at).toISOString(), read: n.read_at !== null }];
    });
  }

  async certificates(userId: string) {
    const r = await this.db.execute<{ id: string; serial: string; score_percent: string; issued_at: Date; title: string; slug: string }>(sql`
      SELECT c.id, c.serial, c.score_percent, c.issued_at, p.title, p.slug
      FROM certificates c JOIN products p ON p.id = c.course_id
      WHERE c.user_id = ${userId} ORDER BY c.issued_at DESC LIMIT 200`);
    return r.rows.map((x) => ({ id: x.id, serial: x.serial, scorePercent: x.score_percent, issuedAt: new Date(x.issued_at).toISOString(), course: x.title, slug: x.slug }));
  }

  async summary(userId: string): Promise<DeskSummary> {
    const bookmarks = await this.db.execute<{ article_id: string; title: string; created_at: Date }>(sql`
      SELECT b.article_id, a.title, b.created_at FROM bookmarks b JOIN clinical_articles a ON a.id = b.article_id
      WHERE b.user_id = ${userId} AND a.status = 'published' ORDER BY b.created_at DESC LIMIT 5`);
    const courses = await this.db.execute<{ course_id: string; slug: string; title: string; videos: number; completed: number; last_video_id: string | null; last_video_title: string | null; updated_at: Date }>(sql`
      WITH mine AS (
        SELECT ch.course_id, max(vp.updated_at) AS updated_at
        FROM video_progress vp JOIN course_videos v ON v.id = vp.video_id JOIN course_chapters ch ON ch.id = v.chapter_id
        WHERE vp.user_id = ${userId} GROUP BY ch.course_id
      )
      SELECT m.course_id, p.slug, p.title, m.updated_at,
        (SELECT count(*)::int FROM course_videos v JOIN course_chapters ch ON ch.id = v.chapter_id WHERE ch.course_id = m.course_id) AS videos,
        (SELECT count(*)::int FROM video_progress vp JOIN course_videos v ON v.id = vp.video_id JOIN course_chapters ch ON ch.id = v.chapter_id
          WHERE ch.course_id = m.course_id AND vp.user_id = ${userId} AND vp.completed_at IS NOT NULL) AS completed,
        last.id AS last_video_id, last.title AS last_video_title
      FROM mine m JOIN products p ON p.id = m.course_id
      LEFT JOIN LATERAL (
        SELECT v.id, v.title FROM video_progress vp JOIN course_videos v ON v.id = vp.video_id JOIN course_chapters ch ON ch.id = v.chapter_id
        WHERE ch.course_id = m.course_id AND vp.user_id = ${userId} ORDER BY vp.updated_at DESC LIMIT 1
      ) last ON true
      WHERE p.deleted_at IS NULL
      ORDER BY m.updated_at DESC LIMIT 10`);
    const decks = await this.db.execute<{ deck_id: string; title: string; due: number; total: number; studied: number; mastered: number }>(sql`
      SELECT d.deck_id, p.title,
        (SELECT count(*)::int FROM flashcard_review_states s JOIN flashcards c ON c.id = s.card_id WHERE c.deck_id = d.deck_id AND s.user_id = ${userId} AND s.due_at <= now()) AS due,
        (SELECT count(*)::int FROM flashcards c WHERE c.deck_id = d.deck_id) AS total,
        (SELECT count(*)::int FROM flashcard_review_states s JOIN flashcards c ON c.id = s.card_id WHERE c.deck_id = d.deck_id AND s.user_id = ${userId}) AS studied,
        (SELECT count(*)::int FROM flashcard_review_states s JOIN flashcards c ON c.id = s.card_id WHERE c.deck_id = d.deck_id AND s.user_id = ${userId} AND s.mastered) AS mastered
      FROM flashcard_desk_items d JOIN products p ON p.id = d.deck_id
      WHERE d.user_id = ${userId} ORDER BY d.created_at DESC LIMIT 20`);
    const attempts = await this.db.execute<{ id: string; title: string | null; kind: string; answered: number; total: number; last_activity_at: Date }>(sql`
      SELECT a.id, e.title, a.kind, a.last_activity_at,
        (SELECT count(*)::int FROM attempt_answers x WHERE x.attempt_id = a.id) AS answered,
        (SELECT count(*)::int FROM attempt_questions x WHERE x.attempt_id = a.id) AS total
      FROM exam_attempts a LEFT JOIN exams e ON e.id = a.exam_id
      WHERE a.user_id = ${userId} AND a.submitted_at IS NULL
      ORDER BY a.last_activity_at DESC LIMIT 5`);
    const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);
    return {
      bookmarks: bookmarks.rows.map((r) => ({ articleId: r.article_id, title: r.title, createdAt: new Date(r.created_at).toISOString() })),
      courses: courses.rows
        .filter((r) => Number(r.completed) < Number(r.videos))
        .map((r) => ({
          courseId: r.course_id,
          slug: r.slug,
          title: r.title,
          videos: Number(r.videos),
          completed: Number(r.completed),
          lastVideoId: r.last_video_id,
          lastVideoTitle: r.last_video_title,
          updatedAt: new Date(r.updated_at).toISOString(),
        })),
      flashcards: decks.rows.map((r) => ({ deckId: r.deck_id, title: r.title, due: Number(r.due), studiedPercent: pct(Number(r.studied), Number(r.total)), masteredPercent: pct(Number(r.mastered), Number(r.total)) })),
      exams: attempts.rows.map((r) => ({ attemptId: r.id, title: r.title, kind: r.kind, answered: Number(r.answered), total: Number(r.total), lastActivityAt: new Date(r.last_activity_at).toISOString() })),
    };
  }
}

@Controller('me')
export class DeskController {
  constructor(private readonly svc: DeskService) {}

  @Get('desk')
  get(@CurrentAuth() auth: AuthContext) {
    return this.svc.summary(auth.userId);
  }

  @Get('inbox')
  inbox(@CurrentAuth() auth: AuthContext) {
    return this.svc.inbox(auth.userId);
  }

  /** The user's course certificates (profile page, reference spec §7.2). */
  @Get('certificates')
  certificates(@CurrentAuth() auth: AuthContext) {
    return this.svc.certificates(auth.userId);
  }
}

@Module({ controllers: [DeskController, SectionSearchController], providers: [DeskService, SectionSearchService] })
export class DeskModule {}
