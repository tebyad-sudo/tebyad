/**
 * Exam scoring (DEC-033, report fields from handoff D-27).
 *
 * - Every question has the same value `pointsPerQuestion` (example from the owner: 3).
 * - A wrong answer costs one third of the question value (example: -1).
 * - Unanswered questions score 0.
 * - "Pass badge" when the total score is STRICTLY greater than `passScore`
 *   (owner's example: 200 questions, max 600, pass when score > 150).
 *   Whether the same threshold scales to other exams is NOT decided yet, so
 *   `passScore` is stored per exam and may be null (no badge).
 *
 * OPEN (see docs/analysis/04-open-questions.md): exact percent formula and
 * rounding. Here: `percentCorrect = correct / total * 100`, rounded to 1 decimal.
 */

export interface AnswerOutcome {
  /** Lesson (درس) the question belongs to, defined by admin (DEC-030). */
  lessonId: string | null;
  /** null = not answered */
  isCorrect: boolean | null;
}

export interface ScoringRules {
  pointsPerQuestion: number;
  /** Total must be strictly greater than this to earn the pass badge. null = no badge. */
  passScore: number | null;
}

export interface LessonBreakdown {
  lessonId: string | null;
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  percentCorrect: number;
}

export interface ExamReport {
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  /** Sum of the negative marks, as a positive number (e.g. 12 wrong × 1 = 12). */
  negativePoints: number;
  score: number;
  maxScore: number;
  percentCorrect: number;
  passed: boolean | null;
  byLesson: LessonBreakdown[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function negativeMarkFor(pointsPerQuestion: number): number {
  return pointsPerQuestion / 3;
}

export function scoreExam(answers: readonly AnswerOutcome[], rules: ScoringRules): ExamReport {
  if (rules.pointsPerQuestion <= 0) throw new RangeError('pointsPerQuestion must be positive');
  const total = answers.length;
  let correct = 0;
  let wrong = 0;
  const lessons = new Map<string | null, LessonBreakdown>();

  for (const a of answers) {
    let l = lessons.get(a.lessonId);
    if (!l) {
      l = { lessonId: a.lessonId, total: 0, correct: 0, wrong: 0, unanswered: 0, percentCorrect: 0 };
      lessons.set(a.lessonId, l);
    }
    l.total++;
    if (a.isCorrect === true) {
      correct++;
      l.correct++;
    } else if (a.isCorrect === false) {
      wrong++;
      l.wrong++;
    } else {
      l.unanswered++;
    }
  }

  const unanswered = total - correct - wrong;
  const negativePoints = round1(wrong * negativeMarkFor(rules.pointsPerQuestion));
  const score = round1(correct * rules.pointsPerQuestion - negativePoints);
  const byLesson = [...lessons.values()].map((l) => ({
    ...l,
    percentCorrect: l.total ? round1((l.correct / l.total) * 100) : 0,
  }));

  return {
    total,
    correct,
    wrong,
    unanswered,
    negativePoints,
    score,
    maxScore: total * rules.pointsPerQuestion,
    percentCorrect: total ? round1((correct / total) * 100) : 0,
    passed: rules.passScore === null ? null : score > rules.passScore,
    byLesson,
  };
}
